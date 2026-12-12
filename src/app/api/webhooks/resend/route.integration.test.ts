import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { createResendMailer, type MailTransport } from "@/lib/email/mailer";
import { emailHmacFor } from "@/lib/email/suppression";
import { POST } from "./route";

// Plan 12 webhook integration: local Postgres + locally signed Svix-style
// payloads verified through the real Resend SDK verify path. Test-only
// secret values, set per-test-process; never real credentials.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_HMAC_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";
const TEST_WEBHOOK_SECRET = `whsec_${Buffer.from(
  "test-webhook-secret-bytes-0123456789",
  "utf8",
).toString("base64")}`;

type SentInput = Parameters<MailTransport["send"]>[0];

function fakeTransport() {
  const calls: SentInput[] = [];
  const transport: MailTransport = {
    async send(input) {
      calls.push(input);
      // Unique per test-file instance: provider ids join webhook events to
      // log rows, so collisions across tests would cross-wire lookups.
      return { id: `test-provider-${suffix()}-${calls.length}` };
    },
  };
  return { calls, transport };
}

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function sign(id: string, timestamp: string, payload: string): string {
  const key = Buffer.from(
    TEST_WEBHOOK_SECRET.replace(/^whsec_/, ""),
    "base64",
  );
  const signature = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${payload}`)
    .digest("base64");
  return `v1,${signature}`;
}

async function postEvent(
  event: Record<string, unknown>,
  options: { badSignature?: boolean } = {},
): Promise<Response> {
  const payload = JSON.stringify(event);
  const id = `msg_test_${suffix()}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = options.badSignature
    ? "v1,bogussignature"
    : sign(id, timestamp, payload);
  const request = new Request("http://localhost/api/webhooks/resend", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": signature,
    },
    body: payload,
  });
  return POST(request);
}

describeDb("plan 12 resend webhook", () => {
  let app: StitchedDbClient;
  const trackedHmacs: string[] = [];

  function track(email: string): string {
    const hmac = emailHmacFor(email, TEST_HMAC_KEY);
    trackedHmacs.push(hmac);
    return hmac;
  }

  function makeMailer(fake: ReturnType<typeof fakeTransport>) {
    return createResendMailer({
      sql: app.sql,
      transport: fake.transport,
      hmacKey: TEST_HMAC_KEY,
    });
  }

  async function providerIdFor(hmac: string): Promise<string> {
    const rows = await app.sql<{ provider_id: string }[]>`
      SELECT provider_id FROM email_log
      WHERE email_hmac = ${hmac} AND provider_id IS NOT NULL
      ORDER BY created_at DESC LIMIT 1
    `;
    const id = rows[0]?.provider_id;
    if (!id) throw new Error("expected a sent email_log row with provider id");
    return id;
  }

  async function suppressionFor(hmac: string) {
    const rows = await app.sql<
      { reason: string; created_at: Date }[]
    >`
      SELECT reason, created_at FROM email_suppressions WHERE email_hmac = ${hmac}
    `;
    return rows[0];
  }

  function emailEvent(
    type: "email.bounced" | "email.complained" | "email.delivered",
    emailId: string,
    email: string,
  ) {
    const base = {
      created_at: new Date().toISOString(),
      email_id: emailId,
      from: "Stitched Thoughts <sign-in@stitchedthoughts.com>",
      to: [email],
      subject: "your link to stitched thoughts.",
      message_id: `mid-${suffix()}`,
    };
    if (type === "email.bounced") {
      return {
        type,
        created_at: base.created_at,
        data: { ...base, bounce: { message: "mailbox unavailable", subType: "", type: "hard" } },
      };
    }
    return { type, created_at: base.created_at, data: base };
  }

  beforeAll(() => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required for db tests");
    process.env.EMAIL_HMAC_KEY = TEST_HMAC_KEY;
    process.env.RESEND_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    app = createDbClient(url);
  });

  afterAll(async () => {
    try {
      const ownerUrl =
        process.env.DATABASE_MIGRATION_URL?.trim() ||
        process.env.DATABASE_URL?.trim();
      if (ownerUrl && trackedHmacs.length > 0) {
        const owner = createDbClient(ownerUrl);
        try {
          await owner.sql`
            DELETE FROM email_log WHERE email_hmac = ANY(${trackedHmacs})
          `;
          await owner.sql`
            DELETE FROM email_suppressions WHERE email_hmac = ANY(${trackedHmacs})
          `;
        } finally {
          await owner.sql.end();
        }
      }
    } catch {
      // Best-effort cleanup only; the throwaway cluster is destroyed anyway.
    }
    await app.sql.end();
  });

  it("bounce suppresses the address and blocks the next send", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `bounce-${suffix()}@example.com`;
    const hmac = track(email);

    const first = await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=t1-${suffix()}`,
    });
    expect(first).toEqual({ sent: true });
    const providerId = await providerIdFor(hmac);

    const response = await postEvent(emailEvent("email.bounced", providerId, email));
    expect(response.status).toBe(200);

    const suppression = await suppressionFor(hmac);
    expect(suppression?.reason).toBe("bounce");
    // postgres.js on this stack returns timestamptz values as strings.
    expect(new Date(suppression?.created_at as unknown as string).getUTCSeconds()).toBe(0);

    const callsBefore = fake.calls.length;
    const second = await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=t2-${suffix()}`,
    });
    expect(second).toEqual({ sent: false });
    expect(fake.calls).toHaveLength(callsBefore);
  });

  it("complaint suppresses with reason complaint", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `complain-${suffix()}@example.com`;
    const hmac = track(email);

    await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=t1-${suffix()}`,
    });
    const providerId = await providerIdFor(hmac);

    const response = await postEvent(
      emailEvent("email.complained", providerId, email),
    );
    expect(response.status).toBe(200);
    expect((await suppressionFor(hmac))?.reason).toBe("complaint");
  });

  it("bad signature is 401 and suppresses nothing", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `badsig-${suffix()}@example.com`;
    const hmac = track(email);

    await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=t1-${suffix()}`,
    });
    const providerId = await providerIdFor(hmac);

    const response = await postEvent(
      emailEvent("email.bounced", providerId, email),
      { badSignature: true },
    );
    expect(response.status).toBe(401);
    expect(await suppressionFor(hmac)).toBeUndefined();
  });

  it("other verified event types are acknowledged without suppression", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `deliv-${suffix()}@example.com`;
    const hmac = track(email);

    await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=t1-${suffix()}`,
    });
    const providerId = await providerIdFor(hmac);

    const response = await postEvent(
      emailEvent("email.delivered", providerId, email),
    );
    expect(response.status).toBe(200);
    expect(await suppressionFor(hmac)).toBeUndefined();
  });
});
