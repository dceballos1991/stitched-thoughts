import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { mintUnsubscribeToken } from "./consent";
import {
  ResendSendError,
  buildUnsubscribeUrl,
  classifyBounce,
  classifySendError,
  createLifecycleMailer,
  lifecycleDedupeKey,
  lifecycleUnsubscribeHeaders,
  resolveLifecyclePostalAddress,
  resolveLifecycleReplyTo,
  type MailTransport,
} from "./mailer";

// Plan 21 WP-B mailer unit tests: no DB (refusals precede any SQL),
// stubbed transport only. The master switch stays off by default.

const TOKEN_SECRET = "test-lifecycle-token-secret-not-a-real-secret-0123456789";

function fakeTransport() {
  const calls: Parameters<MailTransport["send"]>[0][] = [];
  const transport: MailTransport = {
    async send(input) {
      calls.push(input);
      return { id: "provider-1" };
    },
  };
  return { calls, transport };
}

const ENABLED = {
  LIFECYCLE_EMAIL_ENABLED: "1",
  LIFECYCLE_REPLY_TO: "steward desk <desk@mail.example.test>",
  LIFECYCLE_POSTAL_ADDRESS: "Stitched Thoughts, 1 Test Street, Testville",
  LIFECYCLE_TOKEN_SECRET: TOKEN_SECRET,
};

function withoutKey<K extends keyof typeof ENABLED>(
  obj: typeof ENABLED,
  key: K,
): Omit<typeof ENABLED, K> {
  const copy: Partial<typeof ENABLED> = { ...obj };
  delete copy[key];
  return copy as Omit<typeof ENABLED, K>;
}

const DIGEST_INPUT = {
  to: "writer@example.test",
  userId: "user-1",
  stream: "digest" as const,
  templateKey: "thread-digest" as const,
  dedupeKey: "thread-digest:hmac:slot",
  content: {
    template: "thread-digest" as const,
    lines: [{ kind: "moved" as const, threadId: "t1" }],
  },
};

function captureSpy() {
  const calls: { code?: string; route?: string }[] = [];
  return {
    calls,
    captureError: (_thrown: unknown, ctx: { code?: string; route?: string }) => {
      calls.push(ctx);
    },
  };
}

describe("lifecycle mailer refusals (G2/G3/G5)", () => {
  it("master switch unset refuses without provider calls or error logs", async () => {
    const fake = fakeTransport();
    const spy = captureSpy();
    const mailer = createLifecycleMailer({
      env: parseEnv({}),
      transport: fake.transport,
      captureError: spy.captureError,
    });
    expect(await mailer.sendLifecycle(DIGEST_INPUT)).toEqual({
      status: "refused",
      reason: "master-off",
    });
    expect(fake.calls).toHaveLength(0);
    expect(spy.calls).toHaveLength(0);
  });

  it("per-stream kill switch refuses as stream-off", async () => {
    const fake = fakeTransport();
    const mailer = createLifecycleMailer({
      env: parseEnv({ ...ENABLED, LIFECYCLE_DIGEST_ENABLED: "0" }),
      transport: fake.transport,
    });
    expect(await mailer.sendLifecycle(DIGEST_INPUT)).toEqual({
      status: "refused",
      reason: "stream-off",
    });
    expect(fake.calls).toHaveLength(0);
  });

  it("es template is locale-gated off by default (G5)", async () => {
    const fake = fakeTransport();
    const mailer = createLifecycleMailer({
      env: parseEnv(ENABLED),
      transport: fake.transport,
    });
    const outcome = await mailer.sendLifecycle({
      ...DIGEST_INPUT,
      templateKey: "thread-digest-es",
    });
    expect(outcome).toEqual({ status: "refused", reason: "locale-off" });
    expect(fake.calls).toHaveLength(0);
  });

  it("missing reply-to refuses and logs by code only (G3)", async () => {
    const fake = fakeTransport();
    const spy = captureSpy();
    const mailer = createLifecycleMailer({
      env: parseEnv(withoutKey(ENABLED, "LIFECYCLE_REPLY_TO")),
      transport: fake.transport,
      captureError: spy.captureError,
    });
    expect(await mailer.sendLifecycle(DIGEST_INPUT)).toEqual({
      status: "refused",
      reason: "missing-reply-to",
    });
    expect(fake.calls).toHaveLength(0);
    expect(spy.calls).toEqual([
      { code: "lifecycle-missing-reply-to", route: "lifecycle-send" },
    ]);
  });

  it("missing postal address refuses and logs by code only (G3)", async () => {
    const fake = fakeTransport();
    const spy = captureSpy();
    const mailer = createLifecycleMailer({
      env: parseEnv(withoutKey(ENABLED, "LIFECYCLE_POSTAL_ADDRESS")),
      transport: fake.transport,
      captureError: spy.captureError,
    });
    expect(await mailer.sendLifecycle(DIGEST_INPUT)).toEqual({
      status: "refused",
      reason: "missing-postal-address",
    });
    expect(spy.calls[0]?.code).toBe("lifecycle-missing-postal-address");
  });

  it("missing token secret refuses (no footer token can be minted)", async () => {
    const mailer = createLifecycleMailer({
      env: parseEnv(withoutKey(ENABLED, "LIFECYCLE_TOKEN_SECRET")),
      transport: fakeTransport().transport,
      captureError: () => {},
    });
    expect(await mailer.sendLifecycle(DIGEST_INPUT)).toEqual({
      status: "refused",
      reason: "missing-token-secret",
    });
  });

  it("template/content/stream mismatch is a caller bug and throws", async () => {
    const mailer = createLifecycleMailer({
      env: parseEnv(ENABLED),
      transport: fakeTransport().transport,
    });
    await expect(
      mailer.sendLifecycle({ ...DIGEST_INPUT, stream: "line" }),
    ).rejects.toThrow(/does not belong/);
    await expect(
      mailer.sendLifecycle({
        ...DIGEST_INPUT,
        templateKey: "bound-month",
      }),
    ).rejects.toThrow(/does not match/);
  });

  it("resolvers read env, honour explicit overrides, and reject malformed reply-to", () => {
    const env = parseEnv(ENABLED);
    expect(resolveLifecycleReplyTo(env)).toContain("desk@mail.example.test");
    expect(resolveLifecycleReplyTo(env, "other@example.test")).toBe("other@example.test");
    expect(resolveLifecycleReplyTo(parseEnv({}), "not-an-address")).toBeNull();
    expect(resolveLifecyclePostalAddress(env)).toContain("1 Test Street");
    expect(resolveLifecyclePostalAddress(parseEnv({}))).toBeNull();
  });
});

describe("bounce classification (WP-B freezes for WP-H)", () => {
  it("classifyBounce splits permanent, transient, undetermined", () => {
    expect(classifyBounce({ type: "Permanent", subType: "MailboxNotFound" })).toBe("permanent");
    expect(classifyBounce({ type: "Transient", subType: "MailboxFull" })).toBe("transient");
    expect(classifyBounce({ subType: "UnknownUser" })).toBe("permanent");
    expect(classifyBounce({ subType: "TemporaryFailure" })).toBe("transient");
    expect(classifyBounce({ type: "Undetermined", subType: "SomethingElse" })).toBe("undetermined");
    expect(classifyBounce(null)).toBe("undetermined");
    expect(classifyBounce(undefined)).toBe("undetermined");
  });

  it("classifySendError: 4xx permanent (except 429), 5xx/unknown transient", () => {
    expect(classifySendError(new ResendSendError("validation_error", 422))).toBe("permanent");
    expect(classifySendError(new ResendSendError("invalid_api_key", 401))).toBe("permanent");
    expect(classifySendError(new ResendSendError("rate_limit_exceeded", 429))).toBe("transient");
    expect(classifySendError(new ResendSendError("internal_server_error", 500))).toBe("transient");
    expect(classifySendError(new Error("socket hang up"))).toBe("transient");
    expect(classifySendError(new ResendSendError(null, null))).toBe("transient");
  });
});

describe("unsubscribe url + headers + dedupe shape", () => {
  it("builds the WP-F url with WP-A's token", () => {
    const url = buildUnsubscribeUrl({
      baseUrl: "https://stitchedthoughts.com/",
      userId: "user-1",
      stream: "digest",
      secret: TOKEN_SECRET,
    });
    const token = mintUnsubscribeToken("user-1", "digest", TOKEN_SECRET);
    // Integrator seam: WP-F's frozen ?u=&s=&t= shape (the writer id
    // rides the link WP-F parses; the token itself carries no id).
    expect(url).toBe(
      `https://stitchedthoughts.com/api/email/unsubscribe?u=user-1&s=digest&t=${token}`,
    );
  });

  it("RFC 8058 headers carry the url and One-Click post", () => {
    expect(lifecycleUnsubscribeHeaders("https://x.test/u")).toEqual({
      "List-Unsubscribe": "<https://x.test/u>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("dedupe key is template:hmac:slot", () => {
    expect(lifecycleDedupeKey("line-letter", "abc123", "2026-01-02")).toBe(
      "line-letter:abc123:2026-01-02",
    );
  });
});
