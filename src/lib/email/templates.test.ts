import { describe, expect, it } from "vitest";
import {
  renderMagicLink,
  renderOwnerRevealAlert,
  renderPasskeyNotice,
} from "./templates";

const TOKEN = "tok-secret-never-in-subject";

describe("renderMagicLink", () => {
  const url = `https://stitchedthoughts.com/sign-in/continue?token=${TOKEN}`;
  const rendered = renderMagicLink({ url });

  it("uses the exact quiet subject and never puts the token in it", () => {
    expect(rendered.subject).toBe("your link to stitched thoughts.");
    expect(rendered.subject).not.toContain(TOKEN);
    expect(rendered.subject).not.toContain("!");
  });

  it("carries the continue URL and states the 5-minute life", () => {
    expect(rendered.text).toContain(url);
    expect(rendered.text).toContain("5 minutes");
    expect(rendered.html).toContain(`href="${url}"`);
    expect(rendered.text).not.toContain("!");
  });
});

describe("renderOwnerRevealAlert", () => {
  const stitchId = "stitch-11111111-2222-3333-4444-555555555555";
  const moderatorId = "writer-moderator-sentinel";
  const rendered = renderOwnerRevealAlert({
    stitchId,
    moderatorId,
    at: new Date("2026-01-02T03:04:45.678Z"),
  });

  it("carries stitch id, moderator id, and minute-truncated time", () => {
    expect(rendered.text).toContain(stitchId);
    expect(rendered.text).toContain(moderatorId);
    expect(rendered.text).toContain("2026-01-02T03:04:00.000Z");
    expect(rendered.text).not.toContain("45");
  });

  it("carries no writer id, stitch text, or reason field", () => {
    const everything = `${rendered.subject}\n${rendered.text}\n${rendered.html}`;
    expect(everything).not.toContain("writer-revealed-sentinel");
    expect(everything).not.toContain("reason");
    expect(everything).not.toContain("the stitch text itself");
    expect(everything).not.toContain("!");
  });

  it("escapes html interpolation", () => {
    const hostile = renderOwnerRevealAlert({
      stitchId: "<script>alert(1)</script>",
      moderatorId: "mod",
      at: new Date("2026-01-02T03:04:00.000Z"),
    });
    expect(hostile.html).not.toContain("<script>");
    expect(hostile.html).toContain("&lt;script&gt;");
  });
});

describe("renderPasskeyNotice", () => {
  const at = new Date("2026-01-02T03:04:59.000Z");

  it("added notice names only the event and time", () => {
    const rendered = renderPasskeyNotice({ kind: "added", at });
    expect(rendered.subject).toBe("a passkey was added.");
    expect(rendered.text).toContain("a passkey was added to your account.");
    expect(rendered.text).toContain("2026-01-02T03:04:00.000Z");
  });

  it("removed notice names only the event and time", () => {
    const rendered = renderPasskeyNotice({ kind: "removed", at });
    expect(rendered.subject).toBe("a passkey was removed.");
    expect(rendered.text).toContain("a passkey was removed from your account.");
    expect(rendered.text).toContain("2026-01-02T03:04:00.000Z");
  });

  it("carries no credential data", () => {
    for (const kind of ["added", "removed"] as const) {
      const rendered = renderPasskeyNotice({ kind, at });
      const everything = `${rendered.subject}\n${rendered.text}\n${rendered.html}`;
      expect(everything).not.toContain("credentialID");
      expect(everything).not.toContain("publicKey");
      expect(everything).not.toContain("counter");
      expect(everything).not.toContain("!");
    }
  });
});
