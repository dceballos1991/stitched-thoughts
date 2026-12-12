import { afterEach, describe, expect, it } from "vitest";
import {
  assertFakeTransportAllowed,
  clearFakeOutbox,
  createFakeMailer,
  fakeOutbox,
} from "./fake-mailer";

describe("fake mailer", () => {
  afterEach(() => {
    clearFakeOutbox();
  });

  it("captures magic links and reports sent:true", async () => {
    const mailer = createFakeMailer();
    await expect(
      mailer.sendMagicLink({ to: "a@example.com", url: "http://x.test/c?t=1" }),
    ).resolves.toEqual({ sent: true });
    expect(fakeOutbox).toEqual([
      { kind: "magic-link", to: "a@example.com", url: "http://x.test/c?t=1" },
    ]);
  });

  it("captures passkey notices and reveal alerts", async () => {
    const mailer = createFakeMailer();
    await mailer.sendPasskeyNotice({ to: "a@example.com", kind: "added" });
    await mailer.sendOwnerRevealAlert({
      to: "founder@example.com",
      stitchId: "stitch-1",
      moderatorId: "mod-1",
      at: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(fakeOutbox).toHaveLength(2);
    expect(fakeOutbox[0]).toEqual({
      kind: "passkey-notice",
      to: "a@example.com",
      noticeKind: "added",
    });
    expect(fakeOutbox[1]?.kind).toBe("owner-reveal-alert");
  });
});

describe("assertFakeTransportAllowed", () => {
  it("throws with a production Resend key present", () => {
    expect(() =>
      assertFakeTransportAllowed({ RESEND_API_KEY: "re_live_examplekey" }),
    ).toThrow(/MAIL_TRANSPORT=fake/);
  });

  it("allows fake with no key (production-mode previews)", () => {
    expect(() => assertFakeTransportAllowed({})).not.toThrow();
    expect(() =>
      assertFakeTransportAllowed({ RESEND_API_KEY: undefined }),
    ).not.toThrow();
  });

  it("allows fake with a test-mode key", () => {
    expect(() =>
      assertFakeTransportAllowed({ RESEND_API_KEY: "re_test_examplekey" }),
    ).not.toThrow();
  });
});
