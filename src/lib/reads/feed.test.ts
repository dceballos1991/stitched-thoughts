import { describe, expect, it } from "vitest";
import { countForText, isFull } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import goldenJson from "@/test/golden-feeds.json";
import {
  decodeCursor,
  encodeCursor,
  feedViewerKey,
  orderOpenCandidates,
  type OpenCandidate,
} from "./feed";
import { signedOutViewer, type Viewer } from "./serialize";

// Plan 06 unit scope: cursor tamper handling, the shared pure
// rotation against plan 04's golden vectors, and the salted viewer
// key (P6). Database behaviour lives in reads.integration.test.ts.

type GoldenFile = {
  now: string;
  viewerKey: string;
  threads: Thread[];
  openFeedOrder: string[];
};
const golden = goldenJson as unknown as GoldenFile;

function goldenCandidates(): OpenCandidate[] {
  return golden.threads
    .filter((thread) => thread.knottedAt === null)
    .map((thread) => {
      let wordUnits = 0;
      let charUnits = 0;
      for (const stitch of thread.stitches) {
        const counted = countForText(stitch.text);
        if (counted.unit === "word") {
          wordUnits += counted.units;
        } else {
          charUnits += counted.units;
        }
      }
      const last = thread.stitches[thread.stitches.length - 1];
      return {
        threadId: thread.id,
        visibleStitchCount: thread.stitches.length,
        // Plan 19: per-strand fullness; the golden fixture is linear,
        // so domain isFull over the thread is the same test.
        allStrandsAtCap: isFull(thread),
        wordUnits,
        charUnits,
        lastStitchAt: last?.createdAt ?? thread.createdAt,
        lastStitchDateKey: (last?.createdAt ?? thread.createdAt).slice(0, 10),
        createdAt: thread.createdAt,
      };
    });
}

describe("open-feed ordering core", () => {
  it("reproduces the golden page-1 order with the fixed viewer key", () => {
    const ordered = orderOpenCandidates(goldenCandidates(), {
      dateKey: golden.now.slice(0, 10),
      viewerKey: golden.viewerKey,
    });
    expect(ordered.map((candidate) => candidate.threadId)).toEqual(
      golden.openFeedOrder,
    );
  });

  it("drops full threads (8 stitches or a unit cap) from the rotation", () => {
    const ordered = orderOpenCandidates(goldenCandidates(), {
      dateKey: golden.now.slice(0, 10),
      viewerKey: golden.viewerKey,
    });
    expect(ordered.map((candidate) => candidate.threadId)).not.toContain("g-full");
    expect(ordered.map((candidate) => candidate.threadId)).not.toContain("g-knotted");
  });

  it("keeps a split thread with an open strand, drops one where every strand is at cap (plan 19)", () => {
    const base = {
      wordUnits: 900,
      charUnits: 0,
      lastStitchAt: "2026-12-11T09:00:00.000Z",
      lastStitchDateKey: "2026-12-11",
      createdAt: "2026-12-11T08:00:00.000Z",
    };
    const ordered = orderOpenCandidates(
      [
        { ...base, threadId: "split-open", visibleStitchCount: 14, allStrandsAtCap: false },
        { ...base, threadId: "split-full", visibleStitchCount: 14, allStrandsAtCap: true },
      ],
      { dateKey: "2026-12-11", viewerKey: "golden-viewer" },
    );
    expect(ordered.map((candidate) => candidate.threadId)).toEqual(["split-open"]);
  });
});

describe("cursors", () => {
  it("round-trips an open offset cursor", () => {
    const encoded = encodeCursor({ d: "2026-06-10", o: 40 });
    expect(decodeCursor(encoded)).toEqual({ d: "2026-06-10", o: 40 });
  });

  it("round-trips a keyset cursor", () => {
    const encoded = encodeCursor({ at: "2026-06-09T15:00:00.000Z", id: "abc" });
    expect(decodeCursor(encoded)).toEqual({
      at: "2026-06-09T15:00:00.000Z",
      id: "abc",
    });
  });

  it("reads tampered cursors as null (callers restart at page one)", () => {
    expect(decodeCursor("!!!not-a-cursor!!!")).toBeNull();
    expect(decodeCursor(Buffer.from("not json", "utf8").toString("base64url"))).toBeNull();
    expect(decodeCursor(Buffer.from("[1,2]", "utf8").toString("base64url"))).toBeNull();
    expect(decodeCursor("")).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
  });
});

function signedInViewer(userId: string): Viewer {
  return {
    kind: "signed-in",
    userId,
    sessionTokenHash: "hash",
    penName: "someone",
    claimed: true,
    readLanguages: [],
  };
}

describe("feed viewer key (P6)", () => {
  const secret = "test-secret-for-viewer-key";

  it("is stable for one secret, date, and account", () => {
    const a = feedViewerKey({ feedOrderSecret: secret }, signedInViewer("u-1"), "2026-06-10");
    const b = feedViewerKey({ feedOrderSecret: secret }, signedInViewer("u-1"), "2026-06-10");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs across secrets, accounts, and dates", () => {
    const base = feedViewerKey({ feedOrderSecret: secret }, signedInViewer("u-1"), "2026-06-10");
    expect(
      feedViewerKey({ feedOrderSecret: `${secret}-two` }, signedInViewer("u-1"), "2026-06-10"),
    ).not.toBe(base);
    expect(
      feedViewerKey({ feedOrderSecret: secret }, signedInViewer("u-2"), "2026-06-10"),
    ).not.toBe(base);
    expect(
      feedViewerKey({ feedOrderSecret: secret }, signedInViewer("u-1"), "2026-06-11"),
    ).not.toBe(base);
  });

  it("never exposes the raw account id and keys signed-out readers together", () => {
    const key = feedViewerKey(
      { feedOrderSecret: secret },
      signedOutViewer(),
      "2026-06-10",
    );
    expect(key).not.toContain("signed-out");
    expect(
      feedViewerKey({ feedOrderSecret: secret }, signedOutViewer(), "2026-06-10"),
    ).toBe(key);
  });

  it("honours an injected fixed viewer key (golden vectors)", () => {
    expect(
      feedViewerKey(
        { viewerKey: "golden-viewer" },
        signedInViewer("u-1"),
        "2026-06-10",
      ),
    ).toBe("golden-viewer");
  });

  it("fails closed in production without a secret", () => {
    const env = process.env as Record<string, string | undefined>;
    const previous = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      expect(() =>
        feedViewerKey({}, signedInViewer("u-1"), "2026-06-10"),
      ).toThrow("FEED_ORDER_SECRET is required");
    } finally {
      if (previous === undefined) {
        delete env.NODE_ENV;
      } else {
        env.NODE_ENV = previous;
      }
    }
  });
});
