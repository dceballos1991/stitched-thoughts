import { describe, expect, it } from "vitest";
import type { Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { stitchSlipPayload, threadSlipPayload } from "./slip-payload";

// Plan 11 consent scan (unit): slip payloads carry words and
// authored bylines only — no hand ids, mark ids, colours,
// timestamps, counts, or rank on any entry, and anonymous entries
// are words-only even when a crafted stitch smuggles a pen name.

const HAND_ID = "hand-uuid-1111";
const MARK_ID = "mark-uuid-2222";

function stitch(overrides: Partial<Stitch> = {}): Stitch {
  return {
    id: overrides.id ?? "stitch-1",
    threadId: "thread-1",
    parentStitchId: null,
    hand: HAND_ID,
    signature: "named",
    penName: "sabel",
    isMine: false,
    handMark: {
      id: MARK_ID,
      width: 200,
      height: 70,
      strokes: [[10, 10, 60, 10, 60, 30, 10, 30]],
      createdAt: "2026-06-09T09:00:00.000Z",
    },
    text: "the sea was flat that morning",
    createdAt: "2026-06-09T09:00:00.000Z",
    ...overrides,
  };
}

function thread(input: Stitch[], title: string | null = null): Thread {
  const stitches = input.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: input[index - 1]?.id ?? null },
  );
  return {
    id: "thread-1",
    form: "fragment",
    title,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-06-09T09:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: deriveStrands({ stitches, knottedAt: null }),
  };
}

const FORBIDDEN_KEY = /hand|mark|colou?r|timestamp|created|count|rank/i;

function collectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key);
      collectKeys(entry, out);
    }
  }
  return out;
}

function expectConsentSafe(payload: unknown): void {
  for (const key of collectKeys(payload)) {
    expect(FORBIDDEN_KEY.test(key), `forbidden slip field: ${key}`).toBe(false);
  }
  const serialised = JSON.stringify(payload);
  expect(serialised).not.toContain(HAND_ID);
  expect(serialised).not.toContain(MARK_ID);
}

describe("threadSlipPayload", () => {
  it("carries words and authored bylines in thread order, heading from the title", () => {
    const payload = threadSlipPayload(
      thread(
        [
          stitch({ id: "s1", text: "first words here" }),
          stitch({
            id: "s2",
            signature: "anonymous",
            penName: null,
            handMark: null,
            text: "second words here",
          }),
        ],
        "a quiet morning",
      ),
    );
    expect(payload).toEqual({
      kind: "thread",
      heading: "a quiet morning",
      threadRef: "thread-1",
      entries: [
        { words: "first words here", byline: "sabel" },
        { words: "second words here", byline: null },
      ],
    });
    expectConsentSafe(payload);
  });

  it("makes anonymous entries words-only even with a crafted pen name and mark", () => {
    const payload = threadSlipPayload(
      thread([stitch({ signature: "anonymous", penName: "sneaky-name" })]),
    );
    expect(payload.entries).toEqual([
      { words: "the sea was flat that morning", byline: null },
    ]);
    expect(JSON.stringify(payload)).not.toContain("sneaky-name");
    expectConsentSafe(payload);
  });

  it("falls back to the opening words for the heading when untitled", () => {
    const payload = threadSlipPayload(
      thread([stitch({ text: "one two three four five six seven eight" })]),
    );
    expect(payload.heading).toBe("one two three four five six...");
    expectConsentSafe(payload);
  });
});

describe("stitchSlipPayload", () => {
  it("carries one stitch's words and authored byline with no colour at all", () => {
    const payload = stitchSlipPayload(
      thread([stitch({ id: "s9", text: "a single stitch" })]),
      "s9",
    );
    expect(payload).toEqual({
      kind: "stitch",
      stitchRef: "s9",
      words: "a single stitch",
      byline: "sabel",
    });
    expectConsentSafe(payload);
  });

  it("keeps an anonymous single stitch words-only", () => {
    const payload = stitchSlipPayload(
      thread([
        stitch({ id: "s9", signature: "anonymous", penName: "sneaky-name", handMark: null }),
      ]),
      "s9",
    );
    expect(payload?.byline).toBeNull();
    expect(JSON.stringify(payload)).not.toContain("sneaky-name");
    expectConsentSafe(payload);
  });

  it("returns null for a stitch outside the thread", () => {
    expect(stitchSlipPayload(thread([stitch()]), "missing")).toBeNull();
  });
});
