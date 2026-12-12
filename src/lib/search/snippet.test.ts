import { describe, expect, it } from "vitest";
import { countGraphemes } from "@/domain/rules";
import { windowSnippet } from "./snippet";

function highlighted(snippet: { text: string; ranges: [number, number][] }): string[] {
  return snippet.ranges.map(([start, end]) => snippet.text.slice(start, end));
}

describe("windowSnippet word-unit windows", () => {
  it("windows a 50-word stitch to at most 9 words around the match", () => {
    const words = Array.from({ length: 50 }, (_, index) => `word${index}`);
    words[25] = "needle";
    const text = words.join(" ");
    const snippet = windowSnippet(text, "needle");
    expect(snippet).not.toBeNull();
    if (snippet === null) return;
    expect(snippet.text.split(/\s+/u)).toHaveLength(9);
    expect(snippet.text).toContain("needle");
    expect(highlighted(snippet)).toEqual(["needle"]);
    for (const [start, end] of snippet.ranges) {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(snippet.text.length);
      expect(end).toBeGreaterThan(start);
    }
  });

  it("clips the window at the start of the stitch", () => {
    const text = "needle one two three four five six seven eight";
    const snippet = windowSnippet(text, "needle");
    expect(snippet?.text).toBe("needle one two three four");
    expect(snippet?.text.startsWith("needle")).toBe(true);
  });

  it("returns null when the term matches nothing", () => {
    expect(windowSnippet("a quiet harbour at dawn", "needle")).toBeNull();
  });
});

describe("windowSnippet accents", () => {
  it("highlights precomposed and combining accent spellings alike", () => {
    const precomposed = "café"; // é as one code point
    const combining = "café"; // e + combining acute
    const text = `the ${precomposed} by the ${combining} side`;
    const snippet = windowSnippet(text, "cafe");
    expect(snippet).not.toBeNull();
    if (snippet === null) return;
    const hits = highlighted(snippet);
    expect(hits).toContain(precomposed);
    expect(hits).toContain(combining);
  });
});

describe("windowSnippet char-unit windows", () => {
  it("keeps the match span plus/minus 30 graphemes", () => {
    const head = "夜空の向こうに".repeat(8); // 56 graphemes before the match
    const tail = "星が見える丘".repeat(8);
    const text = `${head}銀河${tail}`;
    const snippet = windowSnippet(text, "銀河");
    expect(snippet).not.toBeNull();
    if (snippet === null) return;
    expect(text).toContain(snippet.text);
    expect(countGraphemes(snippet.text)).toBeLessThanOrEqual(2 + 30 + 30);
    expect(countGraphemes(snippet.text)).toBeGreaterThan(30);
    expect(highlighted(snippet)).toEqual(["銀河"]);
  });

  it("never returns the whole stitch as a char-unit snippet", () => {
    const text = "あ".repeat(50) + "狐" + "い".repeat(50);
    const snippet = windowSnippet(text, "狐");
    expect(snippet).not.toBeNull();
    if (snippet === null) return;
    expect(snippet.text).not.toBe(text);
    expect(countGraphemes(snippet.text)).toBeLessThanOrEqual(1 + 30 + 30);
    expect(highlighted(snippet)).toEqual(["狐"]);
  });
});
