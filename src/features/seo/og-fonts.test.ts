import { describe, expect, it } from "vitest";
import { canRenderInSerif } from "./og-fonts";

describe("canRenderInSerif", () => {
  it("renders Latin and Japanese text", () => {
    expect(canRenderInSerif("marrow added to warm milk at midnight.", "en")).toBe(true);
    expect(canRenderInSerif("真夜中の台所でミルクを温めた。", "ja")).toBe(true);
    expect(canRenderInSerif("café déjà vu — 12 words.", "fr")).toBe(true);
  });

  it("renders Han only under a ja thread", () => {
    expect(canRenderInSerif("真夜中", "ja")).toBe(true);
    expect(canRenderInSerif("午夜", "zh")).toBe(false);
  });

  it("falls back wordless for scripts the serif lacks", () => {
    expect(canRenderInSerif("한밤중에 우유를 데웠다", "ko")).toBe(false);
    expect(canRenderInSerif("في منتصف الليل", "ar")).toBe(false);
    expect(canRenderInSerif("среди ночи", "ru")).toBe(false);
    expect(canRenderInSerif("μέσα στη νύχτα", "el")).toBe(false);
  });

  it("falls back wordless for emoji and stacked diacritics", () => {
    expect(canRenderInSerif("warm milk 🥛", "en")).toBe(false);
    expect(canRenderInSerif("tiếng Việt", "vi")).toBe(false);
  });
});
