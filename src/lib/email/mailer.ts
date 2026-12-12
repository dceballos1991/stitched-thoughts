import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import { Resend } from "resend";
import type { Mailer } from "@/lib/auth/mailer-contract";
import { getDbClientFromEnv } from "@/db/client";
import { getEnv } from "@/lib/env";
import { truncateToMinute } from "@/lib/time";
import {
  emailLogExists,
  insertEmailLog,
  markEmailFailed,
  markEmailSent,
} from "./log";
import {
  canonicalEmail,
  computeEmailHmac,
  domainOf,
  isDisposableDomain,
  isSuppressed,
  resolveEmailHmacKey,
} from "./suppression";
import {
  MAGIC_LINK_TEMPLATE_KEY,
  MODERATION_BUDGET_ALERT_TEMPLATE_KEY,
  OWNER_REVEAL_ALERT_TEMPLATE_KEY,
  PASSKEY_ADDED_TEMPLATE_KEY,
  PASSKEY_REMOVED_TEMPLATE_KEY,
  renderMagicLink,
  renderModerationBudgetAlert,
  renderOwnerRevealAlert,
  renderPasskeyNotice,
  type RenderedEmail,
} from "./templates";

// Resend implementation of plan 03's Mailer contract (plan 12). This
// module is the only place the Resend SDK is imported. It schedules
// nothing: callers run it inside next/server's after hook (03 core.ts for magic
// links; 10/03 post-commit for notices) so sends survive the response on
// serverless. Sequence per send: canonicalise → HMAC → suppression /
// disposable check → queued log row (dedupe guard) → provider send with
// Idempotency-Key = dedupe key → log outcome. Only {sent: true} lets the
// caller record a successful-send rate-limit bucket (03).

// The Mailer contract is owned by plan 03 (mailer-contract.ts); this
// module implements it. Re-exported so plan-12 call sites keep one path.
export type { Mailer };

/** The injectable provider seam: production wraps the Resend SDK, tests
 * inject a fake. The idempotency key is the email_log dedupe key. */
export interface MailTransport {
  send(input: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    idempotencyKey: string;
  }): Promise<{ id: string }>;
}

export function createResendTransport(apiKey: string): MailTransport {
  const resend = new Resend(apiKey);
  return {
    async send(input) {
      const { data, error } = await resend.emails.send(
        {
          from: input.from,
          to: input.to,
          subject: input.subject,
          text: input.text,
          html: input.html,
        },
        { idempotencyKey: input.idempotencyKey },
      );
      if (error || !data) {
        // Error name/status only: provider messages can embed addresses.
        throw new Error(
          `resend send failed (${error?.name ?? "unknown"} ${error?.statusCode ?? ""}).`.trim(),
        );
      }
      return { id: data.id };
    },
  };
}

/** Verify a Resend webhook delivery (Svix signature) and return the parsed
 * event. Throws on any signature/format failure — the route maps that to
 * 401. Kept here so the SDK import stays inside src/lib/email. */
export function verifyResendWebhook(args: {
  payload: string;
  id: string;
  timestamp: string;
  signature: string;
  secret: string;
  apiKey?: string;
}) {
  // Verification needs only the signing secret; the key is a placeholder
  // when RESEND_API_KEY is unset so constructing the client stays quiet.
  const resend = new Resend(args.apiKey ?? "verify-only-no-key-required");
  return resend.webhooks.verify({
    payload: args.payload,
    headers: {
      id: args.id,
      timestamp: args.timestamp,
      signature: args.signature,
    },
    webhookSecret: args.secret,
  });
}

export interface ResendMailerDeps {
  /** postgres.js client; defaults to the shared env client. */
  sql?: Sql;
  /** Provider transport; defaults to the Resend SDK transport. */
  transport?: MailTransport;
  /** EMAIL_HMAC_KEY override (tests); defaults to the validated env. */
  hmacKey?: string;
  /** From address; defaults to DEFAULT_MAIL_FROM. */
  from?: string;
  /** Clock override (tests); defaults to the wall clock. */
  now?: () => Date;
}

// No env var is declared for the from address (plan 01 froze the names),
// so it is a code constant the deps can override. The founder verifies
// this exact address/domain in Resend before launch (README step 5).
export const DEFAULT_MAIL_FROM =
  "Stitched Thoughts <sign-in@stitchedthoughts.com>";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Hash of the one-time token inside a magic-link URL for the dedupe key.
 * Prefers the `token` query param; otherwise hashes the whole URL so the
 * token is covered wherever the continue page carries it. The raw token
 * never reaches the database. */
function tokenHashFromUrl(url: string): string {
  let material = url;
  try {
    const token = new URL(url).searchParams.get("token");
    if (token) {
      material = token;
    }
  } catch {
    // Not a parseable URL: hash the string as given.
  }
  return sha256Hex(material);
}

type DeliverArgs = {
  templateKey: string;
  dedupeKey: string;
  emailHmac: string;
  domain: string;
  to: string;
  rendered: RenderedEmail;
  createdAt: Date;
};

type DeliverOutcome = "sent" | "suppressed" | "failed" | "duplicate";

export function createResendMailer(deps: ResendMailerDeps = {}): Mailer {
  const now = deps.now ?? (() => new Date());
  let sharedTransport: MailTransport | null = deps.transport ?? null;

  function getSql(): Sql {
    return deps.sql ?? getDbClientFromEnv().sql;
  }

  function getTransport(): MailTransport {
    if (!sharedTransport) {
      const apiKey = getEnv().RESEND_API_KEY?.trim();
      if (!apiKey) {
        throw new Error(
          "RESEND_API_KEY is required. Set it in your environment (see .env.example).",
        );
      }
      sharedTransport = createResendTransport(apiKey);
    }
    return sharedTransport;
  }

  function hmacKey(): string {
    return resolveEmailHmacKey(deps.hmacKey);
  }

  async function deliver(args: DeliverArgs): Promise<DeliverOutcome> {
    const sql = getSql();
    const suppressed =
      (await isSuppressed(args.emailHmac, sql)) ||
      isDisposableDomain(args.domain);
    if (suppressed) {
      // Same-shape write, no provider call: observers cannot distinguish
      // this path from a normal send by its database footprint.
      await insertEmailLog(
        sql,
        {
          templateKey: args.templateKey,
          dedupeKey: args.dedupeKey,
          emailHmac: args.emailHmac,
          status: "suppressed",
          attempts: 1,
          providerId: null,
        },
        args.createdAt,
      );
      return "suppressed";
    }
    if (await emailLogExists(sql, args.dedupeKey)) {
      return "duplicate";
    }
    const inserted = await insertEmailLog(
      sql,
      {
        templateKey: args.templateKey,
        dedupeKey: args.dedupeKey,
        emailHmac: args.emailHmac,
        status: "queued",
        attempts: 0,
      },
      args.createdAt,
    );
    if (!inserted) {
      return "duplicate";
    }
    try {
      const { id } = await getTransport().send({
        from: deps.from ?? DEFAULT_MAIL_FROM,
        to: args.to,
        subject: args.rendered.subject,
        text: args.rendered.text,
        html: args.rendered.html,
        idempotencyKey: args.dedupeKey,
      });
      await markEmailSent(sql, args.dedupeKey, id, args.createdAt);
      return "sent";
    } catch {
      await markEmailFailed(sql, args.dedupeKey);
      return "failed";
    }
  }

  function recipient(to: string): { canonical: string; emailHmac: string } {
    const canonical = canonicalEmail(to);
    return { canonical, emailHmac: computeEmailHmac(canonical, hmacKey()) };
  }

  return {
    async sendMagicLink({ to, url }) {
      const { canonical, emailHmac } = recipient(to);
      const dedupeKey = `magic:${emailHmac}:${tokenHashFromUrl(url)}`;
      const outcome = await deliver({
        templateKey: MAGIC_LINK_TEMPLATE_KEY,
        dedupeKey,
        emailHmac,
        domain: domainOf(canonical),
        to: canonical,
        rendered: renderMagicLink({ url }),
        createdAt: now(),
      });
      return { sent: outcome === "sent" };
    },

    async sendPasskeyNotice({ to, kind }) {
      const at = now();
      const { canonical, emailHmac } = recipient(to);
      const templateKey =
        kind === "added" ? PASSKEY_ADDED_TEMPLATE_KEY : PASSKEY_REMOVED_TEMPLATE_KEY;
      const eventHash = sha256Hex(
        `passkey:${kind}:${truncateToMinute(at).toISOString()}`,
      );
      await deliver({
        templateKey,
        dedupeKey: `${templateKey}:${emailHmac}:${eventHash}`,
        emailHmac,
        domain: domainOf(canonical),
        to: canonical,
        rendered: renderPasskeyNotice({ kind, at }),
        createdAt: at,
      });
    },

    async sendModerationBudgetAlert(input) {
      const { canonical, emailHmac } = recipient(input.to);
      const eventHash = sha256Hex(
        `moderation-budget:${input.kind}:${input.dedupeScope}`,
      );
      await deliver({
        templateKey: MODERATION_BUDGET_ALERT_TEMPLATE_KEY,
        dedupeKey: `${MODERATION_BUDGET_ALERT_TEMPLATE_KEY}:${emailHmac}:${eventHash}`,
        emailHmac,
        domain: domainOf(canonical),
        to: canonical,
        rendered: renderModerationBudgetAlert({
          kind: input.kind,
          spendUsd: input.spendUsd,
          budgetUsd: input.budgetUsd,
          month: input.month,
          at: input.at,
        }),
        createdAt: input.at,
      });
    },

    async sendOwnerRevealAlert({ to, stitchId, moderatorId, at }) {
      const { canonical, emailHmac } = recipient(to);
      const eventHash = sha256Hex(
        `owner-reveal-alert:${stitchId}:${moderatorId}:${at.toISOString()}`,
      );
      await deliver({
        templateKey: OWNER_REVEAL_ALERT_TEMPLATE_KEY,
        dedupeKey: `${OWNER_REVEAL_ALERT_TEMPLATE_KEY}:${emailHmac}:${eventHash}`,
        emailHmac,
        domain: domainOf(canonical),
        to: canonical,
        rendered: renderOwnerRevealAlert({ stitchId, moderatorId, at }),
        createdAt: now(),
      });
    },
  };
}
