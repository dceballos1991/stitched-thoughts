import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import { Resend } from "resend";
import type { Mailer } from "@/lib/auth/mailer-contract";
import type { LifecycleStream } from "@/domain/types";
import { getDbClientFromEnv } from "@/db/client";
import {
  getEnv,
  lifecycleFromOf,
  lifecycleLocalesOf,
  lifecycleStreamEnabledOf,
  type Env,
} from "@/lib/env";
import { captureServerError } from "@/lib/observability";
import { truncateToMinute } from "@/lib/time";
import { mintUnsubscribeToken } from "./consent";
import {
  deleteEmailLogClaim,
  emailLogExists,
  insertEmailLog,
  markEmailFailed,
  markEmailSent,
  markQueueFailed,
  markQueueSent,
  markQueueSuppressed,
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
  lifecycleBaseOf,
  lifecycleLocaleOf,
  lifecycleStreamOf,
  renderLifecycleContent,
  renderMagicLink,
  renderModerationBudgetAlert,
  renderOwnerRevealAlert,
  renderPasskeyNotice,
  type LifecycleContent,
  type LifecycleFooter,
  type LifecycleTemplateKey,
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
    /** Lifecycle sends only (WP-B): monitored steward inbox. Resend sets
     * the Reply-To header itself from this field. */
    replyTo?: string;
    /** Lifecycle sends only (WP-B): RFC 8058 unsubscribe headers. */
    headers?: Record<string, string>;
  }): Promise<{ id: string }>;
}

/**
 * Provider send failure carrying the provider error name and HTTP
 * status only — provider messages can embed addresses, so the message
 * text never propagates. WP-B's bounce classifier reads these fields.
 */
export class ResendSendError extends Error {
  readonly providerName: string | null;
  readonly statusCode: number | null;

  constructor(providerName: string | null, statusCode: number | null) {
    super(
      `resend send failed (${providerName ?? "unknown"} ${statusCode ?? ""}).`.trim(),
    );
    this.name = "ResendSendError";
    this.providerName = providerName;
    this.statusCode = statusCode;
  }
}

/** Bounce classes (plan 21 WP-B): permanent suppresses, transient retries. */
export type BounceClass = "permanent" | "transient" | "undetermined";

function squashed(value: unknown): string {
  return typeof value === "string"
    ? value.toLowerCase().replace(/[^a-z0-9]/g, "")
    : "";
}

const PERMANENT_BOUNCE_MARKERS = [
  "notfound",
  "mailboxnotfound",
  "userunknown",
  "unknownuser",
  "unknownhost",
  "hostunknown",
  "domainnotfound",
  "invalidaddress",
  "deadaddress",
] as const;

const TRANSIENT_BOUNCE_MARKERS = [
  "mailboxfull",
  "quota",
  "temporary",
  "temporarily",
  "timeout",
  "timedout",
  "connection",
  "greylist",
  "throttl",
  "ratelimit",
  "tryagain",
] as const;

/**
 * Classify a Resend webhook bounce object ({type, subType} strings)
 * for WP-H. The bounce message is never read: it can embed the
 * recipient address. Unknown shapes read as undetermined so WP-H can
 * decline to suppress on a guess.
 */
export function classifyBounce(
  bounce: { type?: unknown; subType?: unknown } | null | undefined,
): BounceClass {
  const type = squashed(bounce?.type);
  const subType = squashed(bounce?.subType);
  if (type.includes("permanent")) return "permanent";
  if (type.includes("transient") || type.includes("temporary")) return "transient";
  if (PERMANENT_BOUNCE_MARKERS.some((m) => subType.includes(m))) {
    return "permanent";
  }
  if (TRANSIENT_BOUNCE_MARKERS.some((m) => subType.includes(m))) {
    return "transient";
  }
  return "undetermined";
}

function statusCodeOf(thrown: unknown): number | null {
  if (thrown instanceof ResendSendError) return thrown.statusCode;
  if (typeof thrown === "object" && thrown !== null && "statusCode" in thrown) {
    const value = (thrown as { statusCode: unknown }).statusCode;
    return typeof value === "number" ? value : null;
  }
  return null;
}

function providerNameOf(thrown: unknown): string {
  if (thrown instanceof ResendSendError) return squashed(thrown.providerName);
  if (typeof thrown === "object" && thrown !== null && "name" in thrown) {
    return squashed((thrown as { name: unknown }).name);
  }
  return "";
}

/**
 * Classify a provider send failure for retry/suppress decisions:
 * 429 and 5xx are transient, other 4xx are permanent, and anything
 * unrecognised reads transient (retryable) rather than permanent.
 */
export function classifySendError(thrown: unknown): "permanent" | "transient" {
  const status = statusCodeOf(thrown);
  if (status !== null) {
    if (status === 429 || status >= 500) return "transient";
    if (status >= 400) return "permanent";
  }
  const name = providerNameOf(thrown);
  if (
    name.includes("ratelimit") ||
    name.includes("timeout") ||
    name.includes("network") ||
    name.includes("temporar")
  ) {
    return "transient";
  }
  if (name.includes("validation") || name.includes("invalid")) {
    return "permanent";
  }
  return "transient";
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
          ...(input.replyTo ? { replyTo: input.replyTo } : {}),
          ...(input.headers ? { headers: input.headers } : {}),
        },
        { idempotencyKey: input.idempotencyKey },
      );
      if (error || !data) {
        // Error name/status only: provider messages can embed addresses.
        throw new ResendSendError(
          error?.name ?? null,
          typeof error?.statusCode === "number" ? error.statusCode : null,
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

// ---------------------------------------------------------------------------
// Lifecycle mailer (plan 21 WP-B). Every lifecycle send goes from the
// lifecycle identity (never sign-in@), carries RFC 8058 one-click
// headers, and records the queue-row → email_log handoff: the queue
// row's dedupe key becomes the email_log row (WP-C enqueues, this
// mailer sends). Refusals are values, not throws: switch-off and
// locale-gated sends return "refused" without provider calls, and a
// missing Reply-To / postal address / token secret refuses and logs
// by error code only (G3 — never a silent substitution).
// ---------------------------------------------------------------------------

/** Sender line printed in every lifecycle footer. */
export const LIFECYCLE_SENDER_LINE = "stitched thoughts letters.";

/** RFC 8058 one-click headers for one unsubscribe URL. */
export function lifecycleUnsubscribeHeaders(
  unsubscribeUrl: string,
): Record<string, string> {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/**
 * The WP-F unsubscribe URL for one writer and stream: GET confirms,
 * POST one-clicks (RFC 8058). The token is WP-A's stateless HMAC; no
 * login token or session material ever rides a lifecycle link.
 */
export function buildUnsubscribeUrl(args: {
  baseUrl: string;
  userId: string;
  stream: LifecycleStream;
  secret: string;
}): string {
  const base = args.baseUrl.trim().replace(/\/+$/, "");
  const token = mintUnsubscribeToken(args.userId, args.stream, args.secret);
  // WP-F's frozen link shape (?u=&s=&t=); integrator seam.
  return `${base}/api/email/unsubscribe?u=${encodeURIComponent(args.userId)}&s=${encodeURIComponent(args.stream)}&t=${token}`;
}

/**
 * Frozen lifecycle dedupe shape (WP-B): `<templateKey>:<emailHmac>:<slot>`.
 * WP-C owns the slot (e.g. the local spool day plus a per-template
 * discriminator); the email_log unique index on this key is the
 * one-send guard that backs WP-C's one-mail-per-day cap.
 */
export function lifecycleDedupeKey(
  templateKey: LifecycleTemplateKey,
  emailHmac: string,
  slot: string,
): string {
  return `${templateKey}:${emailHmac}:${slot}`;
}

/** Reply-To from deps or env; null when missing/malformed (G3 refusal). */
export function resolveLifecycleReplyTo(
  env: Env,
  explicit?: string,
): string | null {
  const value = explicit?.trim() || env.LIFECYCLE_REPLY_TO?.trim();
  if (!value || !value.includes("@")) return null;
  return value;
}

/** Postal address from deps or env; null when missing (G3 refusal). */
export function resolveLifecyclePostalAddress(
  env: Env,
  explicit?: string,
): string | null {
  const value = explicit?.trim() || env.LIFECYCLE_POSTAL_ADDRESS?.trim();
  return value ? value : null;
}

function appBaseUrlOf(explicit?: string): string {
  const raw =
    explicit?.trim() ||
    process.env.BETTER_AUTH_URL?.trim() ||
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export interface LifecycleMailerDeps {
  /** postgres.js client; defaults to the shared env client. */
  sql?: Sql;
  /** Provider transport; defaults to the Resend SDK transport. */
  transport?: MailTransport;
  /** EMAIL_HMAC_KEY override (tests); defaults to the validated env. */
  hmacKey?: string;
  /** Validated env; defaults to getEnv(). Tests pass parseEnv({...}). */
  env?: Env;
  /** LIFECYCLE_TOKEN_SECRET override (tests); defaults to env. */
  tokenSecret?: string;
  /** LIFECYCLE_REPLY_TO override (tests); defaults to env. */
  replyTo?: string;
  /** LIFECYCLE_POSTAL_ADDRESS override (tests); defaults to env. */
  postalAddress?: string;
  /** From override (tests); defaults to lifecycleFromOf(env). */
  from?: string;
  /** Public base URL for deep links; defaults to BETTER_AUTH_URL. */
  appBaseUrl?: string;
  /** Clock override (tests); defaults to the wall clock. */
  now?: () => Date;
  /** Code-and-name-only error sink for G3 refusals (tests inject a spy). */
  captureError?: (
    thrown: unknown,
    context: { code?: string; route?: string },
  ) => void;
}

export type LifecycleRefusalReason =
  | "master-off"
  | "stream-off"
  | "locale-off"
  | "missing-reply-to"
  | "missing-postal-address"
  | "missing-token-secret";

export type LifecycleSendOutcome =
  | { status: "sent"; providerId: string }
  | { status: "suppressed" }
  | { status: "duplicate" }
  | { status: "failed"; bounceClass: "permanent" | "transient" }
  | { status: "refused"; reason: LifecycleRefusalReason };

export interface LifecycleSendInput {
  /** Recipient address (canonicalised here; never logged raw). */
  to: string;
  /** Recipient writer id (token mint + queue row only; never logged). */
  userId: string;
  stream: LifecycleStream;
  templateKey: LifecycleTemplateKey;
  /** Queue row's dedupe key (see lifecycleDedupeKey); the email_log claim. */
  dedupeKey: string;
  /** email_send_queue row to move to its terminal state, when queued by WP-C. */
  queueRowId?: string;
  content: LifecycleContent;
}

export interface LifecycleMailer {
  sendLifecycle(input: LifecycleSendInput): Promise<LifecycleSendOutcome>;
}

export function createLifecycleMailer(
  deps: LifecycleMailerDeps = {},
): LifecycleMailer {
  const now = deps.now ?? (() => new Date());
  const capture =
    deps.captureError ?? ((thrown, ctx) => captureServerError(thrown, ctx));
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

  function refuse(
    reason: LifecycleRefusalReason,
  ): LifecycleSendOutcome {
    // G3: configuration refusals are logged by code only. Switch-off
    // refusals are the expected off state and stay quiet (WP-C records
    // the no-op drain).
    if (reason.startsWith("missing-")) {
      capture(new Error("lifecycle send refused."), {
        code: `lifecycle-${reason}`,
        route: "lifecycle-send",
      });
    }
    return { status: "refused", reason };
  }

  return {
    async sendLifecycle(input) {
      const env = deps.env ?? getEnv();
      const base = lifecycleBaseOf(input.templateKey);
      if (!base || base !== input.content.template) {
        throw new Error("lifecycle template key does not match its content.");
      }
      if (lifecycleStreamOf(input.templateKey) !== input.stream) {
        throw new Error("lifecycle template key does not belong to its stream.");
      }
      if (!lifecycleStreamEnabledOf(env, input.stream)) {
        // Distinguish master-off from a per-stream kill switch for WP-C.
        const master = env.LIFECYCLE_EMAIL_ENABLED === "1";
        return refuse(master ? "stream-off" : "master-off");
      }
      const locale = lifecycleLocaleOf(input.templateKey);
      const allowedLocales = new Set(
        lifecycleLocalesOf(env).map((l) => l.split("-")[0]?.toLowerCase()),
      );
      if (!allowedLocales.has(locale)) {
        return refuse("locale-off");
      }
      const replyTo = resolveLifecycleReplyTo(env, deps.replyTo);
      if (!replyTo) return refuse("missing-reply-to");
      const postalAddress = resolveLifecyclePostalAddress(
        env,
        deps.postalAddress,
      );
      if (!postalAddress) return refuse("missing-postal-address");
      const tokenSecret =
        deps.tokenSecret?.trim() || env.LIFECYCLE_TOKEN_SECRET?.trim();
      if (!tokenSecret) return refuse("missing-token-secret");

      const sql = getSql();
      const canonical = canonicalEmail(input.to);
      const emailHmac = computeEmailHmac(
        canonical,
        resolveEmailHmacKey(deps.hmacKey),
      );
      const at = now();

      const suppressed =
        (await isSuppressed(emailHmac, sql)) ||
        isDisposableDomain(domainOf(canonical));
      if (suppressed) {
        await insertEmailLog(
          sql,
          {
            templateKey: input.templateKey,
            dedupeKey: input.dedupeKey,
            emailHmac,
            status: "suppressed",
            attempts: 1,
            providerId: null,
          },
          at,
        );
        if (input.queueRowId) {
          await markQueueSuppressed(sql, input.queueRowId);
        }
        return { status: "suppressed" };
      }

      const baseUrl = appBaseUrlOf(deps.appBaseUrl);
      const unsubscribeUrl = buildUnsubscribeUrl({
        baseUrl,
        userId: input.userId,
        stream: input.stream,
        secret: tokenSecret,
      });
      const footer: LifecycleFooter = {
        senderLine: LIFECYCLE_SENDER_LINE,
        postalAddress,
        unsubscribeUrl,
        preferencesUrl: `${baseUrl}/me`,
      };
      // Render before the dedupe claim: a content error is a caller
      // bug and writes no rows either side.
      const rendered = renderLifecycleContent({
        content: input.content,
        locale,
        baseUrl,
        footer,
      });

      if (await emailLogExists(sql, input.dedupeKey)) {
        return { status: "duplicate" };
      }
      const inserted = await insertEmailLog(
        sql,
        {
          templateKey: input.templateKey,
          dedupeKey: input.dedupeKey,
          emailHmac,
          status: "queued",
          attempts: 0,
        },
        at,
      );
      if (!inserted) {
        return { status: "duplicate" };
      }

      try {
        const { id } = await getTransport().send({
          from: deps.from ?? lifecycleFromOf(env),
          to: canonical,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          idempotencyKey: input.dedupeKey,
          replyTo,
          headers: lifecycleUnsubscribeHeaders(unsubscribeUrl),
        });
        await markEmailSent(sql, input.dedupeKey, id, at);
        if (input.queueRowId) {
          await markQueueSent(sql, input.queueRowId, id, at);
        }
        return { status: "sent", providerId: id };
      } catch (err) {
        const bounceClass = classifySendError(err);
        if (bounceClass === "transient") {
          // Integrator seam (WP-C retry ladder): nothing delivered, so
          // release this call's email_log claim and leave the queue
          // row queued for WP-C's +1h/+6h/+24h backoff. Permanent
          // failures stay terminal on both rows.
          await deleteEmailLogClaim(sql, input.dedupeKey);
        } else {
          await markEmailFailed(sql, input.dedupeKey);
          if (input.queueRowId) {
            await markQueueFailed(sql, input.queueRowId);
          }
        }
        return { status: "failed", bounceClass };
      }
    },
  };
}
