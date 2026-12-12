import { describe, expect, it } from "vitest";
import {
  HAND_MARK_LOOKUP_LIMIT,
  normalizeHandMarkIds,
} from "./hand-marks";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

describe("normalizeHandMarkIds (D-51 lookup input shaping)", () => {
  it("dedupes while preserving first-seen order", () => {
    expect(normalizeHandMarkIds([ID_B, ID_A, ID_B])).toEqual([ID_B, ID_A]);
  });

  it("drops empty, non-UUID, and non-string ids without throwing", () => {
    expect(
      normalizeHandMarkIds(["", "nope", ID_A, "mark-a", ID_B]),
    ).toEqual([ID_A, ID_B]);
    expect(
      normalizeHandMarkIds([null, undefined, 42] as unknown as string[]),
    ).toEqual([]);
  });

  it("caps at HAND_MARK_LOOKUP_LIMIT", () => {
    const ids = Array.from({ length: HAND_MARK_LOOKUP_LIMIT + 50 }, (_, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    const out = normalizeHandMarkIds(ids);
    expect(out).toHaveLength(HAND_MARK_LOOKUP_LIMIT);
    expect(out[0]).toBe(ids[0]);
  });
});
