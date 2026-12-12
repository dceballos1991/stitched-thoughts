import { getDbClientFromEnv } from "@/db/client";
import { getEnv } from "@/lib/env";
import { findEmailHmacByProviderId } from "@/lib/email/log";
import { verifyResendWebhook } from "@/lib/email/mailer";
import {
  canonicalEmail,
  computeEmailHmac,
  resolveEmailHmacKey,
  suppressEmailHmac,
  type SuppressionReason,
} from "@/lib/email/suppression";

// Resend bounce/complaint webhook (plan 12, step 4). Signature failure is
// 401; a verified bounce/complaint inserts one email_suppressions row
// (ON CONFLICT DO NOTHING, minute-truncated created_at) keyed by the
// email HMAC resolved through email_log.provider_id, and every later send
// to that HMAC takes the silent suppressed path. Other event types are
// acknowledged and ignored. The Resend SDK stays in src/lib/email.

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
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

  const reason: SuppressionReason | null =
    event.type === "email.bounced"
      ? "bounce"
      : event.type === "email.complained"
        ? "complaint"
        : null;

  if (reason && (event.type === "email.bounced" || event.type === "email.complained")) {
    const sql = getDbClientFromEnv().sql;
    const { email_id: emailId, to } = event.data;
    let emailHmac = emailId
      ? await findEmailHmacByProviderId(sql, emailId)
      : null;
    if (!emailHmac && Array.isArray(to) && to.length > 0 && to[0]) {
      emailHmac = computeEmailHmac(
        canonicalEmail(to[0]),
        resolveEmailHmacKey(),
      );
    }
    if (emailHmac) {
      await suppressEmailHmac(sql, emailHmac, reason);
    }
  }

  return json({ received: true }, 200);
}
