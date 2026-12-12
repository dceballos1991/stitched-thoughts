import { describe, expect, it } from "vitest";
import {
  LIFECYCLE_TEMPLATE_KEYS,
  isLifecycleTemplateKey,
  lifecycleBaseOf,
  lifecycleLocaleOf,
  lifecycleStreamOf,
  renderBoundMonth,
  renderInvitePrompt,
  renderLifecycleContent,
  renderLineLetter,
  renderOnboardingDoor,
  renderOnboardingRead,
  renderProductNote,
  renderReturnTouch,
  renderThreadDigest,
  type LifecycleFooter,
} from "./templates";

// Plan 21 WP-B template tests: subject/preview carry no line text, no
// stitch lead ever reaches a lifecycle body, footer carries postal
// address + one-click unsubscribe + preference link.

const BASE = "https://stitchedthoughts.com";
const LINE = "the ferry was late again, and nobody on the quay minded.";
const FOOTER: LifecycleFooter = {
  senderLine: "stitched thoughts letters.",
  postalAddress: "Stitched Thoughts, 1 Test Street, Testville",
  unsubscribeUrl: `${BASE}/api/email/unsubscribe?u=user-1&s=line&t=tok`,
  preferencesUrl: `${BASE}/me`,
};

function all(rendered: { subject: string; preview: string; text: string; html: string }) {
  // The exclamation ban is on copy, not on the dark-mode stylesheet's
  // `!important` declarations, so the style block is out of scope here.
  const html = rendered.html.replace(/<style>[\s\S]*?<\/style>/, "");
  return `${rendered.subject}\n${rendered.preview}\n${rendered.text}\n${html}`;
}

describe("lifecycle catalogue (plan 21 WP-B)", () => {
  it("holds 8 base keys × en/es/ja = 24 keys", () => {
    expect(LIFECYCLE_TEMPLATE_KEYS).toHaveLength(24);
    expect(isLifecycleTemplateKey("line-letter")).toBe(true);
    expect(isLifecycleTemplateKey("line-letter-es")).toBe(true);
    expect(isLifecycleTemplateKey("product-note-ja")).toBe(true);
    expect(isLifecycleTemplateKey("magic-link")).toBe(false);
    expect(isLifecycleTemplateKey("nope")).toBe(false);
  });

  it("maps keys to frozen streams and locales", () => {
    expect(lifecycleStreamOf("line-letter")).toBe("line");
    expect(lifecycleStreamOf("onboarding-door")).toBe("line");
    expect(lifecycleStreamOf("onboarding-read-ja")).toBe("line");
    expect(lifecycleStreamOf("thread-digest")).toBe("digest");
    expect(lifecycleStreamOf("return-touch")).toBe("digest");
    expect(lifecycleStreamOf("invite-prompt-es")).toBe("invites");
    expect(lifecycleStreamOf("bound-month")).toBe("bound-month");
    expect(lifecycleStreamOf("product-note")).toBe("product-notes");
    expect(lifecycleStreamOf("magic-link")).toBeNull();
    expect(lifecycleBaseOf("thread-digest-ja")).toBe("thread-digest");
    expect(lifecycleLocaleOf("thread-digest")).toBe("en");
    expect(lifecycleLocaleOf("thread-digest-es")).toBe("es");
    expect(lifecycleLocaleOf("thread-digest-ja")).toBe("ja");
  });
});

describe("renderLineLetter", () => {
  const daily = renderLineLetter({
    cadence: "daily",
    lineText: LINE,
    dailyLineId: "line-2026-01-02",
    baseUrl: BASE,
    footer: FOOTER,
  });

  it("uses the frozen subject and a content-free preview", () => {
    expect(daily.subject).toBe("today's line.");
    expect(daily.preview).toBe("today's line, in english.");
    expect(daily.subject).not.toContain(LINE);
    expect(daily.preview).not.toContain(LINE);
    expect(daily.subject).not.toContain("ferry");
  });

  it("quotes the line in the body only, with a dailyLineId deep link", () => {
    expect(daily.text).toContain(LINE);
    expect(daily.html).toContain(LINE);
    expect(daily.text).toContain(`${BASE}/?dailyLineId=line-2026-01-02`);
    expect(daily.text).not.toContain("!");
    expect(daily.html).not.toContain("<img");
  });

  it("escapes line html", () => {
    const hostile = renderLineLetter({
      cadence: "daily",
      lineText: "<script>alert(1)</script>",
      dailyLineId: "l1",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(hostile.html).not.toContain("<script>");
    expect(hostile.html).toContain("&lt;script&gt;");
  });

  it("renders the real seed word and gloss from the day's entry", () => {
    const seeded = renderLineLetter({
      cadence: "daily",
      lineText: LINE,
      seedWord: "hoarfrost",
      seedGloss: "white frost on grass on a clear cold night",
      dailyLineId: "l1",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(seeded.text).toContain(
      "seed: hoarfrost — white frost on grass on a clear cold night.",
    );
    expect(seeded.html).toContain("hoarfrost");
    expect(seeded.html).toContain("white frost on grass on a clear cold night.");
    expect(seeded.subject).not.toContain("hoarfrost");
    expect(seeded.preview).not.toContain("hoarfrost");
  });

  it("html is a centred table column with a dark-mode twin and no images", () => {
    expect(daily.html).toContain('role="presentation"');
    expect(daily.html).toContain("max-width:560px");
    expect(daily.html).toContain("prefers-color-scheme:dark");
    expect(daily.html).toContain("color-scheme:light dark");
    expect(daily.html).not.toContain("<img");
    expect(daily.html).toContain(
      `href="${BASE}/?dailyLineId=line-2026-01-02"`,
    );
  });

  it("weekly doors describe form, hands, and still-open state text-free", () => {
    const weekly = renderLineLetter({
      cadence: "weekly",
      lineText: LINE,
      dailyLineId: "line-mon",
      doors: [
        { threadId: "t1", form: "story", hands: 3 },
        { threadId: "t2", form: "poem", hands: 1 },
        { threadId: "t3", form: "fragment", hands: null },
      ],
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(weekly.text).toContain("a story, 3 hands, still open.");
    expect(weekly.text).toContain("a poem, 1 hand, still open.");
    expect(weekly.text).toContain("a fragment, still open.");
    expect(weekly.text).toContain(`${BASE}/t/t1`);
    expect(weekly.html).toContain("a story, 3 hands, still open.");
  });

  it("ignores a door form outside the canonical forms", () => {
    const weekly = renderLineLetter({
      cadence: "weekly",
      lineText: LINE,
      dailyLineId: "line-mon",
      doors: [{ threadId: "t1", form: "<script>alert(1)</script>", hands: 2 }],
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(weekly.html).not.toContain("<script>alert");
    expect(weekly.text).toContain("2 hands, still open.");
  });

  it("weekly variant renders at most three open doors by thread id", () => {
    const weekly = renderLineLetter({
      cadence: "weekly",
      lineText: LINE,
      dailyLineId: "line-mon",
      doorThreadIds: ["t1", "t2", "t3", "t4"],
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(weekly.text).toContain(`${BASE}/t/t1`);
    expect(weekly.text).toContain(`${BASE}/t/t3`);
    expect(weekly.text).not.toContain("/t/t4");
    expect(weekly.subject).toBe("today's line.");
  });

  it("es variant carries es subject/preview and no line there", () => {
    const es = renderLineLetter({
      cadence: "daily",
      lineText: LINE,
      dailyLineId: "l1",
      locale: "es",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(es.subject).toBe("la línea de hoy.");
    expect(es.preview).not.toContain(LINE);
    expect(es.text).toContain(LINE);
  });
});

describe("lifecycle footer (every template)", () => {
  const rendered = [
    renderThreadDigest({
      lines: [{ kind: "moved", threadId: "t1" }],
      baseUrl: BASE,
      footer: FOOTER,
    }),
    renderBoundMonth({ baseUrl: BASE, footer: FOOTER }),
    renderProductNote({ bodyText: "a plain change.", baseUrl: BASE, footer: FOOTER }),
    renderOnboardingDoor({ dailyLineId: "l1", baseUrl: BASE, footer: FOOTER }),
  ];

  it("carries postal address, preference link, and unsubscribe link", () => {
    for (const r of rendered) {
      expect(r.text).toContain(FOOTER.postalAddress);
      expect(r.text).toContain(FOOTER.preferencesUrl);
      expect(r.text).toContain(FOOTER.unsubscribeUrl);
      expect(r.html).toContain(FOOTER.postalAddress);
      expect(r.html).not.toContain("<img");
      expect(r.text).not.toContain("!");
    }
  });

  it("refuses a missing postal address or unsubscribe url", () => {
    expect(() =>
      renderBoundMonth({
        baseUrl: BASE,
        footer: { ...FOOTER, postalAddress: "" },
      }),
    ).toThrow(/missing postalAddress/);
    expect(() =>
      renderBoundMonth({
        baseUrl: BASE,
        footer: { ...FOOTER, unsubscribeUrl: " " },
      }),
    ).toThrow(/missing unsubscribeUrl/);
  });
});

describe("renderThreadDigest", () => {
  it("uses the frozen subject and text-free moved/knotted lines", () => {
    const r = renderThreadDigest({
      lines: [
        { kind: "moved", threadId: "thread-a" },
        { kind: "knotted", threadId: "thread-b" },
      ],
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(r.subject).toBe("a thread you are in moved.");
    expect(r.text).toContain("a thread you are in moved since you left it.");
    expect(r.text).toContain("a thread you are in was knotted.");
    expect(r.text).toContain(`${BASE}/t/thread-a`);
    expect(r.text).toContain(`${BASE}/t/thread-b`);
    expect(all(r)).not.toContain("!");
  });

  it("renders at most three lines and refuses an empty digest", () => {
    const r = renderThreadDigest({
      lines: [
        { kind: "moved", threadId: "t1" },
        { kind: "moved", threadId: "t2" },
        { kind: "knotted", threadId: "t3" },
        { kind: "moved", threadId: "t4" },
      ],
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(r.text).not.toContain("/t/t4");
    expect(() =>
      renderThreadDigest({ lines: [], baseUrl: BASE, footer: FOOTER }),
    ).toThrow(/at least one line/);
  });
});

describe("renderInvitePrompt", () => {
  it("names the inviter only when given one (F12), else someone", () => {
    const named = renderInvitePrompt({
      inviterPenName: "moth light",
      threadId: "t1",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(named.subject).toBe("you were invited to add a stitch.");
    expect(named.text).toContain("moth light invited you to add a stitch.");

    const anon = renderInvitePrompt({
      inviterPenName: null,
      threadId: "t1",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(anon.text).toContain("someone invited you to add a stitch.");
    expect(anon.text).not.toContain("moth light");
  });

  it("escapes the inviter name in html", () => {
    const r = renderInvitePrompt({
      inviterPenName: "<b>x</b>",
      threadId: "t1",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(r.html).not.toContain("<b>x</b>");
    expect(r.html).toContain("&lt;b&gt;");
  });
});

describe("onboarding letters carry no line text", () => {
  it("onboarding-door uses the frozen subject and no quotable text", () => {
    const r = renderOnboardingDoor({
      dailyLineId: "line-1",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(r.subject).toBe("today's line is still there.");
    expect(r.text).toContain("short is fine.");
    expect(r.text).not.toContain(LINE);
    expect(r.text).toContain("dailyLineId=line-1");
  });

  it("onboarding-read uses the frozen subject", () => {
    const r = renderOnboardingRead({ baseUrl: BASE, footer: FOOTER });
    expect(r.subject).toBe("there is time to read first.");
    expect(r.text).not.toContain(LINE);
  });
});

describe("renderReturnTouch", () => {
  it("day-14 is factual; day-30 offers the weekly downgrade; neither counts absence", () => {
    const d14 = renderReturnTouch({ variant: "day14", threadId: "t1", baseUrl: BASE, footer: FOOTER });
    const d30 = renderReturnTouch({ variant: "day30", threadId: "t1", baseUrl: BASE, footer: FOOTER });
    expect(d14.subject).toBe("a thread you are in has moved.");
    expect(d30.subject).toBe("a thread you are in has moved.");
    expect(d14.text).toContain("no words are owed.");
    expect(d30.text).toContain("weekly is quieter.");
    for (const r of [d14, d30]) {
      expect(r.text).not.toContain("30 days");
      expect(r.text).not.toContain("14 days");
      expect(r.text).not.toContain("missed");
      expect(r.text).toContain(`${BASE}/t/t1`);
    }
  });
});

describe("renderBoundMonth and renderProductNote", () => {
  it("bound-month links to /me only (plus footer)", () => {
    const r = renderBoundMonth({ baseUrl: BASE, footer: FOOTER });
    expect(r.subject).toBe("your month, bound.");
    expect(r.text).toContain(`${BASE}/me`);
    expect(r.text).not.toContain("attachment");
    expect(r.html).not.toContain("<img");
  });

  it("product-note renders founder paragraphs verbatim, escaped", () => {
    const r = renderProductNote({
      bodyText: "first plain change.\n\nsecond <change>.",
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(r.subject).toBe("a note on changes here.");
    expect(r.text).toContain("first plain change.");
    expect(r.html).toContain("second &lt;change&gt;.");
    expect(() => renderProductNote({ bodyText: " ", baseUrl: BASE, footer: FOOTER })).toThrow(
      /required/,
    );
  });
});

describe("renderLifecycleContent dispatch", () => {
  it("renders by content template", () => {
    const r = renderLifecycleContent({
      content: { template: "bound-month" },
      baseUrl: BASE,
      footer: FOOTER,
    });
    expect(r.subject).toBe("your month, bound.");
  });
});
