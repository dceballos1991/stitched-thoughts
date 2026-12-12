import { describe, expect, it } from "vitest";
import { FAKE_MARK_HEIGHT, FAKE_MARK_WIDTH, fakeHandMarkFor } from "./fake-marks";
import { WRITERS } from "./seed/writers";

describe("fakeHandMarkFor", () => {
  it("is deterministic: the same pen name always draws the same mark", () => {
    for (const writer of WRITERS) {
      expect(fakeHandMarkFor(writer.penName)).toEqual(fakeHandMarkFor(writer.penName));
    }
    expect(fakeHandMarkFor("someone else entirely")).toEqual(
      fakeHandMarkFor("someone else entirely"),
    );
  });

  it("gives a mark to about 70% of writers and none to the rest", () => {
    const withMarks = WRITERS.filter(
      (writer) => fakeHandMarkFor(writer.penName) !== null,
    );
    const share = withMarks.length / WRITERS.length;
    expect(share).toBeGreaterThanOrEqual(0.6);
    expect(share).toBeLessThanOrEqual(0.8);
  });

  it("draws distinct marks for distinct writers (no shared template)", () => {
    const seen = new Set<string>();
    for (const writer of WRITERS) {
      const mark = fakeHandMarkFor(writer.penName);
      if (mark === null) continue;
      const key = JSON.stringify(mark.strokes);
      expect(seen.has(key), `${writer.penName} mark repeats another writer`).toBe(false);
      seen.add(key);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("normalises every mark into the 200x70 box, quantised to 0.1", () => {
    for (const writer of WRITERS) {
      const mark = fakeHandMarkFor(writer.penName);
      if (mark === null) continue;
      expect(mark.width).toBe(FAKE_MARK_WIDTH);
      expect(mark.height).toBe(FAKE_MARK_HEIGHT);
      expect(mark.strokes.length).toBeGreaterThanOrEqual(1);
      expect(mark.strokes.length).toBeLessThanOrEqual(4);
      for (const stroke of mark.strokes) {
        expect(stroke.length).toBeGreaterThanOrEqual(6);
        expect(stroke.length % 2).toBe(0);
        for (let i = 0; i < stroke.length; i += 1) {
          const value = stroke[i] as number;
          expect(Number.isFinite(value)).toBe(true);
          expect(Math.round(value * 10) / 10).toBe(value);
          if (i % 2 === 0) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(FAKE_MARK_WIDTH);
          } else {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(FAKE_MARK_HEIGHT);
          }
        }
      }
    }
  });

  it("keeps every mark within the 12 KB serialised limit", () => {
    for (const writer of WRITERS) {
      const mark = fakeHandMarkFor(writer.penName);
      if (mark === null) continue;
      const bytes = new TextEncoder().encode(
        JSON.stringify({ width: mark.width, height: mark.height, strokes: mark.strokes }),
      ).length;
      expect(bytes, `${writer.penName} mark size`).toBeLessThanOrEqual(12 * 1024);
    }
  });

  it("gives each mark a stable id and creation time", () => {
    const mark = fakeHandMarkFor("sabel");
    expect(mark).not.toBeNull();
    expect(mark?.id).toContain("sabel");
    expect(mark?.createdAt).toBe(fakeHandMarkFor("sabel")?.createdAt);
    expect(Number.isNaN(Date.parse(mark?.createdAt ?? ""))).toBe(false);
  });
});
