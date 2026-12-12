import { getDbClientFromEnv } from "@/db/client";
import { getEnv } from "@/lib/env";
import { verifyResendWebhook } from "@/lib/email/mailer";
import {
  canonicalEmail,
  computeEmailHmac,
  resolveEmailHmacKey,
  suppressEmailHmac,
  type SuppressionReason,
} from "@/lib/email/suppression";
import {
  classifyResendBounce,
  countTransientBounces,
  findLogRowByProviderId,
  recordWebhookEvent,
  sanitizeBounceSubtype,
  TRANSIENT_SUPPRESS_THRESHOLD,
  type WebhookEventKind,
} from "@/lib/email/webhook-health";
import type { Sql } from "postgres";

// Resend bounce/complaint webhook (plan 12, hardened by plan 21 WP-H).
// Signature failure is 401. A verified delivery is recorded once in
// email_webhook_events (the svix id dedupes provider retries), then:
// permanent bounces and complaints suppress the HMAC across every
// stream (the one global list, F-2); transient bounces never suppress
// on first sight — only the fourth soft/undetermined bounce for the
// same HMAC inside 30 days does. Provider-side failed/suppressed
// outcomes record without suppressing. Opens, clicks, deliveries and
// every other event type are acknowledged only: opens/clicks are
// per-writer behaviour data and are never stored (D-54). The Resend
// SDK stays in src/lib/email.
function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

function eventTime(createdAt: string): Date {
  const parsed = new Date(createdAt);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

type Recipient = {
  emailHmac: string | null;
  templateKey: string | null;
};

/** Resolve the HMAC (and template) for a delivery: the email_log row
 * behind provider_id first, the payload's first recipient as the
 * fallback exactly as plan 12 did. Raw addresses never leave memory. */
async function resolveRecipient(
  sql: Sql,
  emailId: string | null,
  to: unknown,
): Promise<Recipient> {
  if (emailId) {
    const logRow = await findLogRowByProviderId(sql, emailId);
    if (logRow) {
      return { emailHmac: logRow.email_hmac, templateKey: logRow.template_key };
    }
  }
  if (Array.isArray(to) && typeof to[0] === "string" && to[0]) {
    return {
      emailHmac: computeEmailHmac(canonicalEmail(to[0]), resolveEmailHmacKey()),
      templateKey: null,
    };
  }
  return { emailHmac: null, templateKey: null };
}

export async function POST(request: Request): Promise<Response> {
  let env: ReturnType<typeof getEnv>;
  try {
    env = getEnv();
  } catch {
    return json({ error: "webhook not configured." }, 500);
  }
  const secret = env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return json({ error: "webhook not configured." }, 500);
  }

  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const signature = request.headers.get("svix-signature");
  if (!id || !timestamp || !signature) {
    return json({ error: "invalid signature." }, 401);
  }

  const payload = await request.text();
  let event: ReturnType<typeof verifyResendWebhook>;
  try {
    event = verifyResendWebhook({
      payload,
      id,
      timestamp,
      signature,
      secret,
      apiKey: env.RESEND_API_KEY?.trim() || undefined,
    });
  } catch {
    return json({ error: "invalid signature." }, 401);
  }

  const sql = getDbClientFromEnv().sql;
  const at = eventTime(event.created_at);

  if (event.type === "email.bounced") {
    const bounceClass = classifyResendBounce(event.data.bounce);
    const kind: WebhookEventKind =
      bounceClass === "permanent"
        ? "hard_bounce"
        : bounceClass === "transient"
          ? "soft_bounce"
          : "undetermined_bounce";
    const recipient = await resolveRecipient(
      sql,
      event.data.email_id ?? null,
      event.data.to,
    );
    await recordWebhookEvent(sql, {
      providerEventId: id,
      providerId: event.data.email_id ?? null,
      emailHmac: recipient.emailHmac,
      templateKey: recipient.templateKey,
      kind,
      bounceSubtype: sanitizeBounceSubtype(event.data.bounce?.subType),
      at,
    });
    if (recipient.emailHmac && bounceClass === "permanent") {
      await suppressEmailHmac(sql, recipient.emailHmac, "bounce", at);
    } else if (recipient.emailHmac) {
      const transientCount = await countTransientBounces(
        sql,
        recipient.emailHmac,
        at,
      );
      if (transientCount >= TRANSIENT_SUPPRESS_THRESHOLD) {
        await suppressEmailHmac(sql, recipient.emailHmac, "bounce", at);
      }
    }
    return json({ received: true }, 200);
  }

  if (event.type === "email.complained") {
    const recipient = await resolveRecipient(
      sql,
      event.data.email_id ?? null,
      event.data.to,
    );
    await recordWebhookEvent(sql, {
      providerEventId: id,
      providerId: event.data.email_id ?? null,
      emailHmac: recipient.emailHmac,
      templateKey: recipient.templateKey,
      kind: "complaint",
      at,
    });
    if (recipient.emailHmac) {
      await suppressEmailHmac(sql, recipient.emailHmac, "complaint", at);
    }
    return json({ received: true }, 200);
  }

  if (event.type === "email.failed" || event.type === "email.suppressed") {
    const recipient = await resolveRecipient(
      sql,
      event.data.email_id ?? null,
      event.data.to,
    );
    await recordWebhookEvent(sql, {
      providerEventId: id,
      providerId: event.data.email_id ?? null,
      emailHmac: recipient.emailHmac,
      templateKey: recipient.templateKey,
      kind: event.type === "email.failed" ? "provider_failed" : "provider_suppressed",
      at,
    });
    return json({ received: true }, 200);
  }

  if (event.type === "suppression.added") {
    // A Resend-side suppression (dashboard or their own bounce/
    // complaint handling) mirrors into the local permanent list.
    // The raw address is HMACed in memory and never stored.
    const reason: SuppressionReason =
      event.data.origin === "complaint" ? "complaint" : "bounce";
    const emailHmac = computeEmailHmac(
      canonicalEmail(event.data.email),
      resolveEmailHmacKey(),
    );
    await recordWebhookEvent(sql, {
      providerEventId: id,
      providerId: null,
      emailHmac,
      templateKey: null,
      kind: reason === "complaint" ? "complaint" : "hard_bounce",
      at,
    });
    await suppressEmailHmac(sql, emailHmac, reason, at);
    return json({ received: true }, 200);
  }

  // suppression.removed lands here too: a Resend-side removal never
  // unsuppresses locally (F-2 — the local list is permanent), and no
  // other event type changes local state.
  return json({ received: true }, 200);
}
