import { describe, expect, it } from "vitest";
import {
  classifyResendBounce,
  sanitizeBounceSubtype,
  streamOfTemplateKey,
} from "./webhook-health";

// Plan 21 WP-H unit coverage: the bounce classifier is the suppression
// decision, so its vocabulary table is pinned here. Resend sends
// SES-style "Permanent"/"Transient"/"Undetermined"; spare vocabularies
// ("hard"/"soft"/"temporary") classify the same way, and anything
// unrecognised is undetermined — never a first-sight suppression.

describe("classifyResendBounce", () => {
  it.each(["Permanent", "permanent", " PERMANENT ", "hard", "Hard"])(
    "classifies %j as permanent",
    (type) => {
      expect(classifyResendBounce({ type })).toBe("permanent");
    },
  );

  it.each(["Transient", "transient", "soft", "Soft", "temporary", " Temporary "])(
    "classifies %j as transient",
    (type) => {
      expect(classifyResendBounce({ type })).toBe("transient");
    },
  );

  it.each(["Undetermined", "undetermined", "", "weird-new-word"])(
    "classifies %j as undetermined",
    (type) => {
      expect(classifyResendBounce({ type })).toBe("undetermined");
    },
  );

  it("classifies missing or non-string types as undetermined", () => {
    expect(classifyResendBounce({})).toBe("undetermined");
    expect(classifyResendBounce({ type: 42 })).toBe("undetermined");
    expect(classifyResendBounce({ type: null })).toBe("undetermined");
    expect(classifyResendBounce(null)).toBe("undetermined");
    expect(classifyResendBounce(undefined)).toBe("undetermined");
  });

  it("ignores the subtype when the type is known", () => {
    expect(
      classifyResendBounce({ type: "Transient", subType: "NoEmail" }),
    ).toBe("transient");
    expect(
      classifyResendBounce({ type: "Permanent", subType: "MailboxFull" }),
    ).toBe("permanent");
  });
});

describe("sanitizeBounceSubtype", () => {
  it("keeps single-token subtypes", () => {
    expect(sanitizeBounceSubtype("MailboxFull")).toBe("MailboxFull");
    expect(sanitizeBounceSubtype(" NoEmail ")).toBe("NoEmail");
  });

  it("drops free text that could embed an address", () => {
    expect(sanitizeBounceSubtype("550 5.1.1 <someone@example.com>")).toBeNull();
    expect(sanitizeBounceSubtype("")).toBeNull();
    expect(sanitizeBounceSubtype("x".repeat(41))).toBeNull();
    expect(sanitizeBounceSubtype(42)).toBeNull();
    expect(sanitizeBounceSubtype(undefined)).toBeNull();
  });
});

describe("streamOfTemplateKey", () => {
  it.each([
    ["line-letter", "line"],
    ["onboarding-door", "line"],
    ["onboarding-read", "line"],
    ["thread-digest", "digest"],
    ["return-touch", "digest"],
    ["invite-prompt", "invites"],
    ["bound-month", "bound-month"],
    ["product-note", "product-notes"],
  ] as const)("maps %s to %s", (key, stream) => {
    expect(streamOfTemplateKey(key)).toBe(stream);
  });

  it("maps locale-suffixed twins to the same stream", () => {
    expect(streamOfTemplateKey("line-letter-es")).toBe("line");
    expect(streamOfTemplateKey("thread-digest-ja")).toBe("digest");
    expect(streamOfTemplateKey("LINE-LETTER-ES")).toBe("line");
  });

  it("returns null for transactional and unknown keys", () => {
    expect(streamOfTemplateKey("magic-link")).toBeNull();
    expect(streamOfTemplateKey("passkey-added")).toBeNull();
    expect(streamOfTemplateKey("owner-reveal-alert")).toBeNull();
    expect(streamOfTemplateKey("no-such-template")).toBeNull();
    expect(streamOfTemplateKey(null)).toBeNull();
    expect(streamOfTemplateKey(undefined)).toBeNull();
    expect(streamOfTemplateKey("")).toBeNull();
  });
});
