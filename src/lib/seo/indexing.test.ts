import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import manifest from "@/app/manifest";
import type { PublicThreadBody } from "@/lib/reads/thread-body";
import {
  INDEX_ROBOTS,
  NOINDEX_ROBOTS,
  SITE_URL,
  langAttr,
  localeForLang,
  resolveIndexing,
  robotsFor,
  threadBodyDescription,
  threadBodyLabel,
} from "./indexing";

// SEO-A indexing policy (S1/S2/S5): sim and preview hosts are
// noindex everywhere; http mode off previews indexes. Metadata
// text comes from the public body only — no pen name for an
// anonymous opening, no counts, no instants.

function body(
  overrides: Partial<PublicThreadBody> = {},
): PublicThreadBody {
  return {
    id: "11111111-2222-3333-4444-555555555555",
    form: "fragment",
    title: null,
    lang: "en",
    seed: null,
    tags: [],
    createdAt: "2026-06-09T09:00:00.000Z",
    knottedAt: "2026-06-09T10:00:00.000Z",
    stitches: [
      {
        id: "st-opening",
        parentStitchId: null,
        hand: "hand-random-1",
        signature: "anonymous",
        penName: null,
        text: "from the doorway i had only watched the rain come down.",
        handMarkId: null,
        createdAt: "2026-06-09T09:00:00.000Z",
      },
    ],
    knottedEndIds: [],
    ...overrides,
  };
}

describe("resolveIndexing", () => {
  const httpEnv = { DATABASE_URL: "postgres://127.0.0.1/db" };
  const simEnv = { DATABASE_URL: "" };

  it("indexes http mode on an ordinary host", () => {
    expect(resolveIndexing(httpEnv, "www.stitchedthoughts.com")).toBe("index");
    expect(resolveIndexing(httpEnv, "localhost:4482")).toBe("index");
    expect(resolveIndexing(httpEnv, undefined)).toBe("index");
  });

  it("noindexes simulator mode however it was selected", () => {
    expect(resolveIndexing(simEnv, "www.stitchedthoughts.com")).toBe("noindex");
    expect(resolveIndexing({ ...httpEnv, NEXT_PUBLIC_ENABLE_SIM: "1" }, "localhost")).toBe("noindex");
    expect(resolveIndexing(httpEnv, "demo.stitchedthoughts.com")).toBe("noindex");
  });

  it("noindexes every vercel.app preview host even in http mode", () => {
    expect(resolveIndexing(httpEnv, "stitched-git-feat.vercel.app")).toBe("noindex");
    expect(resolveIndexing(httpEnv, "preview.vercel.app:443")).toBe("noindex");
  });

  it("indexes only allowlisted hosts in http mode (S2, review P2)", () => {
    expect(resolveIndexing(httpEnv, "stitchedthoughts.com")).toBe("index");
    expect(resolveIndexing(httpEnv, "staging.example.com")).toBe("noindex");
    expect(resolveIndexing(httpEnv, "alias-domain.example")).toBe("noindex");
    expect(resolveIndexing(httpEnv, "127.0.0.1:4486")).toBe("index");
  });

  it("normalizes host spelling before gating (review P5)", () => {
    expect(resolveIndexing(httpEnv, "WWW.STITCHEDTHOUGHTS.COM")).toBe("index");
    expect(resolveIndexing(httpEnv, "www.stitchedthoughts.com.")).toBe("index");
    expect(resolveIndexing(httpEnv, "preview.vercel.app.")).toBe("noindex");
    expect(resolveIndexing(httpEnv, "DEMO.stitchedthoughts.com")).toBe("noindex");
  });
});

describe("robotsFor", () => {
  it("private surfaces are noindex in both modes", () => {
    expect(robotsFor("index", "private")).toBe(NOINDEX_ROBOTS);
    expect(robotsFor("noindex", "private")).toBe(NOINDEX_ROBOTS);
  });

  it("public surfaces follow the mode", () => {
    expect(robotsFor("index", "public")).toBe(INDEX_ROBOTS);
    expect(robotsFor("noindex", "public")).toBe(NOINDEX_ROBOTS);
  });

  it("noindex carries noarchive/nosnippet fencing", () => {
    expect(NOINDEX_ROBOTS).toMatchObject({
      index: false,
      follow: false,
      googleBot: { noarchive: true, nosnippet: true, noimageindex: true },
    });
  });
});

describe("localeForLang and langAttr", () => {
  it("maps primary subtags to og locales", () => {
    expect(localeForLang("es")).toBe("es_ES");
    expect(localeForLang("ja")).toBe("ja_JP");
    expect(localeForLang("en-US")).toBe("en_US");
  });

  it("omits undetermined and unknown languages", () => {
    expect(localeForLang("und")).toBeUndefined();
    expect(localeForLang("xx")).toBeUndefined();
    expect(langAttr("und")).toBeUndefined();
    expect(langAttr("")).toBeUndefined();
    expect(langAttr("es")).toBe("es");
  });
});

describe("threadBodyLabel", () => {
  it("prefers the thread title", () => {
    expect(threadBodyLabel(body({ title: "marrow" }))).toBe("marrow");
  });

  it("falls back to the first six counted opening words", () => {
    expect(threadBodyLabel(body())).toBe("from the doorway i had only...");
  });

  it("short openings stand whole", () => {
    const short = body();
    short.stitches = [
      { ...short.stitches[0]!, text: "warm milk at midnight." },
    ];
    expect(threadBodyLabel(short)).toBe("warm milk at midnight.");
  });
});

describe("threadBodyDescription", () => {
  it("uses opening words with no byline, hand or count", () => {
    const description = threadBodyDescription(body());
    expect(description).toBe(
      "from the doorway i had only watched the rain come down.",
    );
    expect(description).not.toContain("anonymous");
    expect(description).not.toContain("hand");
  });

  it("cuts long openings at a word boundary near 155 characters", () => {
    const long = body();
    long.stitches = [
      {
        ...long.stitches[0]!,
        text: Array.from({ length: 60 }, (_, i) => `word${i}`).join(" "),
      },
    ];
    const description = threadBodyDescription(long);
    expect(description.length).toBeLessThanOrEqual(158);
    expect(description.endsWith("...")).toBe(true);
    expect(description.startsWith("word0 word1")).toBe(true);
  });

  it("a named opening still contributes no pen name", () => {
    const named = body();
    named.stitches = [
      {
        ...named.stitches[0]!,
        signature: "named",
        penName: "secretpen",
        text: "quiet words from a named hand today.",
      },
    ];
    expect(threadBodyDescription(named)).not.toContain("secretpen");
    expect(JSON.stringify(threadBodyLabel(named))).not.toContain("secretpen");
  });
});

describe("robots.ts", () => {
  it("allows crawling everywhere so noindex is seen, disallowing only api and kit", () => {
    const result = robots();
    expect(result.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    const rules = Array.isArray(result.rules) ? result.rules : [result.rules];
    const star = rules.find((rule) => rule.userAgent === "*");
    expect(star?.allow).toBe("/");
    expect(star?.disallow).toEqual(["/api/", "/kit", "/kit/"]);
  });

  it("uses the canonical www host (S1)", () => {
    expect(SITE_URL).toBe("https://www.stitchedthoughts.com");
  });
});

describe("manifest.ts", () => {
  it("is minimal with a public start_url and plain icons", () => {
    const result = manifest();
    expect(result.name).toBe("stitched thoughts");
    expect(result.short_name).toBe("stitched");
    expect(result.start_url).toBe("/");
    expect(result.display).toBe("minimal-ui");
    const srcs = (result.icons ?? []).map((icon) => icon.src);
    expect(srcs).toContain("/icon.svg");
    expect(srcs).toContain("/apple-icon.png");
    expect(srcs.join(" ")).not.toContain("/me");
  });
});
