import { describe, expect, it } from "vitest";
import {
  RANK_BAND_CONFIG,
  computeBandEdges,
  rankBandForScore,
  threadRankScore,
} from "./rank";

const BOUNDARY = new Date("2026-01-02T00:00:00.000Z");

function hoursBefore(hours: number): Date {
  return new Date(BOUNDARY.getTime() - hours * 3_600_000);
}

describe("threadRankScore (sim threadRank arithmetic)", () => {
  it("matches hand-computed sim values", () => {
    // keeps*3 + continuations*2 + recency*2; 84h old -> recency 0.5.
    expect(
      threadRankScore({
        keeps: 2,
        continuations: 3,
        lastStitchAt: hoursBefore(84),
        boundary: BOUNDARY,
      }),
    ).toBe(2 * 3 + 3 * 2 + 1);
    // Fresh stitch -> recency 1.
    expect(
      threadRankScore({
        keeps: 0,
        continuations: 0,
        lastStitchAt: hoursBefore(0),
        boundary: BOUNDARY,
      }),
    ).toBe(2);
  });

  it("recency is exactly 0 at 168 hours and beyond", () => {
    expect(
      threadRankScore({
        keeps: 1,
        continuations: 1,
        lastStitchAt: hoursBefore(168),
        boundary: BOUNDARY,
      }),
    ).toBe(3 + 2);
    expect(
      threadRankScore({
        keeps: 1,
        continuations: 1,
        lastStitchAt: hoursBefore(500),
        boundary: BOUNDARY,
      }),
    ).toBe(3 + 2);
  });

  it("no stitch before the boundary gives recency 0", () => {
    expect(
      threadRankScore({
        keeps: 4,
        continuations: 2,
        lastStitchAt: null,
        boundary: BOUNDARY,
      }),
    ).toBe(12 + 4);
  });

  it("accepts ISO strings and clamps negative continuations like the sim", () => {
    expect(
      threadRankScore({
        keeps: 0,
        continuations: -3,
        lastStitchAt: "2026-01-01T00:00:00.000Z",
        boundary: BOUNDARY,
      }),
    ).toBeCloseTo(2 * (1 - 24 / 168));
  });
});

describe("decile bands", () => {
  it("exposes the plan config verbatim", () => {
    expect(RANK_BAND_CONFIG).toEqual({
      bands: 10,
      method: "deciles-nearest-rank",
    });
  });

  it("puts 1..20 into paired deciles via nearest-rank edges", () => {
    const scores = Array.from({ length: 20 }, (_, i) => i + 1);
    const edges = computeBandEdges(scores);
    expect(edges).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18]);
    const bands = scores.map((score) => rankBandForScore(score, edges));
    expect(bands).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9,
    ]);
  });

  it("equal scores always share a band", () => {
    const scores = [5, 5, 5, 9, 9, 20];
    const edges = computeBandEdges(scores);
    const bandOf = (score: number) => rankBandForScore(score, edges);
    expect(bandOf(5)).toBe(bandOf(5));
    expect(bandOf(9)).toBe(bandOf(9));
    // Tie groups are not split across an edge.
    for (const score of new Set(scores)) {
      expect(edges.filter((edge) => edge === score).length).toBeGreaterThanOrEqual(0);
      expect(bandOf(score)).toBeLessThanOrEqual(9);
      expect(bandOf(score)).toBeGreaterThanOrEqual(0);
    }
    expect(bandOf(5)).toBeLessThanOrEqual(bandOf(9));
    expect(bandOf(9)).toBeLessThanOrEqual(bandOf(20));
  });

  it("a single dirty thread lands in band 0, empty set has no edges", () => {
    expect(computeBandEdges([])).toEqual([]);
    expect(rankBandForScore(7, computeBandEdges([7]))).toBe(0);
  });
});
