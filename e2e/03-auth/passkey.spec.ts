import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Passkey enrolment in a real browser (D-22): a Chromium virtual
// authenticator (CDP WebAuthn) enrols after magic-link sign-in;
// a stale session (>10 min) is refused at the enrol commit.
// Requires the same dev env as claim-flow.spec.ts plus
// DATABASE_MIGRATION_URL (owner) for the stale-session fixture.

async function signInWithMagicLink(
  page: import("@playwright/test").Page,
  email: string,
): Promise<void> {
  const file = process.env.FAKE_MAIL_OUTBOX_FILE?.trim();
  if (!file) throw new Error("FAKE_MAIL_OUTBOX_FILE is required");
  await page.goto("/sign-in");
  await page.getByLabel("email", { exact: true }).fill(email);
  await page.getByRole("button", { name: /send the link/ }).click();
  await expect(page.getByText(/check your email/)).toBeVisible();
  let url = "";
  for (let attempt = 0; attempt < 50 && url === ""; attempt += 1) {
    if (existsSync(file)) {
      const lines = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as { to: string; url?: string });
      url = lines.find((entry) => entry.to === email)?.url ?? "";
    }
    if (url === "") await new Promise((r) => setTimeout(r, 100));
  }
  if (url === "") throw new Error("no magic link captured");
  const parsed = new URL(url);
  await page.goto(parsed.pathname + parsed.search);
  await page.getByRole("button", { name: /continue/ }).click();
  await page.waitForURL((url) => url.pathname === "/");
}

async function enrolPasskey(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const generate = await fetch(
      "/api/auth/passkey/generate-register-options",
    );
    if (!generate.ok) {
      return { step: "generate", status: generate.status };
    }
    const raw = (await generate.json()) as {
      challenge: string;
      user: { id: string; name: string; displayName?: string };
      excludeCredentials?: { id: string; type?: string; transports?: string[] }[];
      [key: string]: unknown;
    };
    const b64 = (value: string): Uint8Array =>
      Uint8Array.from(
        atob(value.replace(/-/g, "+").replace(/_/g, "/")),
        (ch) => ch.charCodeAt(0),
      );
    const options = {
      ...raw,
      challenge: b64(raw.challenge),
      user: { ...raw.user, id: b64(raw.user.id) },
      excludeCredentials: (raw.excludeCredentials ?? []).map((cred) => ({
        ...cred,
        id: b64(cred.id),
      })),
    } as unknown as PublicKeyCredentialCreationOptions;
    const credential = (await navigator.credentials.create({
      publicKey: options,
    })) as PublicKeyCredential | null;
    if (!credential) return { step: "create", status: 0 };
    const response = credential.toJSON();
    const verify = await fetch("/api/auth/passkey/verify-registration", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ response, name: "e2e key" }),
    });
    return { step: "verify", status: verify.status };
  });
}

test("passkey enrols after sign-in and enrolment needs recent auth", async ({
  page,
}) => {
  const email = `pk-${Date.now()}@passkey.test`;
  await signInWithMagicLink(page, email);

  const cdp = await page.context().newCDPSession(page);
  let authenticatorId = "";
  try {
    await cdp.send("WebAuthn.enable");
    const added = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    authenticatorId = added.authenticatorId;
  } catch (error) {
    test.skip(true, `virtual authenticator unavailable: ${String(error)}`);
    return;
  }

  try {
    const enrolled = await enrolPasskey(page);
    expect(enrolled).toEqual({ step: "verify", status: 200 });
    // The post-commit enrolment notice was captured by the fake
    // mailer (file mirror of the in-memory outbox).
    const outboxFile = process.env.FAKE_MAIL_OUTBOX_FILE ?? "";
    let noticeSeen = false;
    for (let i = 0; i < 30 && !noticeSeen; i += 1) {
      if (existsSync(outboxFile)) {
        const lines = readFileSync(outboxFile, "utf8")
          .split("\n")
          .filter((line) => line.trim() !== "")
          .map((line) => JSON.parse(line) as { kind: string; to: string });
        noticeSeen = lines.some(
          (entry) => entry.kind === "passkey-notice" && entry.to === email,
        );
      }
      if (!noticeSeen) await new Promise((r) => setTimeout(r, 100));
    }
    expect(noticeSeen).toBe(true);
    const listed = await page.evaluate(async () => {
      const response = await fetch("/api/auth/passkey/list-user-passkeys");
      return (await response.json()) as { id: string }[];
    });
    expect(listed.length).toBe(1);

    // Stale session: age the session row past the recent-auth
    // window through the owner connection, then enrolment commit
    // must be refused.
    const migrationUrl = process.env.DATABASE_MIGRATION_URL?.trim();
    test.skip(!migrationUrl, "DATABASE_MIGRATION_URL required for stale fixture");
    if (migrationUrl) {
      const { default: postgres } = await import("postgres");
      const owner = postgres(migrationUrl, { prepare: false });
      try {
        await owner`
          update session
          set created_at = date_trunc('minute', now() - interval '11 minutes')
          where user_id = (select id from "user" where email = ${email})
        `;
      } finally {
        await owner.end();
      }
      const refused = await enrolPasskey(page);
      expect(refused.status).toBe(403);
    }
  } finally {
    await cdp
      .send("WebAuthn.removeVirtualAuthenticator", {
        authenticatorId,
      })
      .catch(() => undefined);
  }
});
