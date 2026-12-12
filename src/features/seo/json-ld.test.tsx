import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ThreadJsonLd, homeJsonLd, threadJsonLd, type ShareProjectionLike } from "./json-ld";

const namedOpening: ShareProjectionLike = {
  id: "11111111-1111-1111-1111-111111111111",
  title: "warm milk",
  lang: "en",
  openingText: "marrow added to warm milk at midnight and waited",
  openingSignature: "named",
  openingPenName: "moth light",
  openingDay: "2026-06-10",
};

const anonymousOpening: ShareProjectionLike = {
  ...namedOpening,
  title: null,
  openingSignature: "anonymous",
  openingPenName: null,
};

describe("home JSON-LD", () => {
  it("is a WebSite plus Organization graph with no SearchAction", () => {
    const data = homeJsonLd();
    const json = JSON.stringify(data);
    expect(json).not.toContain("SearchAction");
    expect(json).not.toContain("potentialAction");
    const graph = data["@graph"] as { "@type": string }[];
    expect(graph.map((node) => node["@type"])).toEqual([
      "WebSite",
      "Organization",
    ]);
    expect(json).toContain("https://www.stitchedthoughts.com/");
  });
});

describe("thread JSON-LD", () => {
  it("attributes a named opening to its writer's profile", () => {
    const data = threadJsonLd(namedOpening);
    expect(data?.["@type"]).toEqual(["CreativeWork", "DiscussionForumPosting"]);
    expect(data?.headline).toBe("warm milk");
    expect(data?.datePublished).toBe("2026-06-10");
    expect(data?.inLanguage).toBe("en");
    expect(data?.author).toEqual({
      "@type": "Person",
      name: "moth light",
      url: "https://www.stitchedthoughts.com/w/moth%20light",
    });
  });

  it("carries no author and no pen name for an anonymous opening", () => {
    const data = threadJsonLd(anonymousOpening);
    expect(data).not.toBeNull();
    expect(data).not.toHaveProperty("author");
    expect(JSON.stringify(data)).not.toContain("moth");
    expect(data?.headline).toBe("marrow added to warm milk at...");
  });

  it("never carries counts, per-stitch authors, or finer than day dates", () => {
    const json = JSON.stringify(threadJsonLd(namedOpening));
    expect(json.toLowerCase()).not.toContain("count");
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    const author = (threadJsonLd(namedOpening)?.author ?? {}) as object;
    expect(Array.isArray(author)).toBe(false);
  });

  it("omits the language for undetermined threads", () => {
    const data = threadJsonLd({ ...anonymousOpening, lang: "und" });
    expect(data?.inLanguage).toBeUndefined();
  });

  it("returns null without a projection", () => {
    expect(threadJsonLd(null)).toBeNull();
  });

  it("renders nothing without a projection", () => {
    const { container } = render(<ThreadJsonLd projection={null} />);
    expect(container.querySelector("script")).toBeNull();
  });

  it("escapes stitch text so it cannot close the script element", () => {
    const hostile: ShareProjectionLike = {
      ...anonymousOpening,
      openingText: "words </script><script>alert(1)</script> more words here now",
    };
    const { container } = render(<ThreadJsonLd projection={hostile} />);
    const script = container.querySelector("script");
    expect(script?.getAttribute("type")).toBe("application/ld+json");
    const raw = script?.textContent ?? "";
    expect(raw).not.toContain("</script><script>");
    expect(raw).toContain("\\u003c/script>");
    expect(() => JSON.parse(raw)).not.toThrow();
  });
});
