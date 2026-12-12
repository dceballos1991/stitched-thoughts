import { describe, expect, it } from "vitest";
import { StitchedError } from "@/data/errors";
import {
  HAND_MARK_MAX_SERIALIZED_BYTES,
  validateHandMarkInput,
  type HandMarkInput,
} from "./validate";

// Plan 11 validator fuzz (unit): every ported bound from the sim's
// validateHandMarkInput, and every rejection carries the single
// `invalid-hand-mark` code (R13) — never too-long/unknown/not-allowed.

function mark(
  overrides: Partial<HandMarkInput> = {},
): HandMarkInput {
  return {
    width: overrides.width ?? 200,
    height: overrides.height ?? 70,
    strokes: overrides.strokes ?? [[10, 10, 60, 10, 60, 30, 10, 30]],
  };
}

function expectInvalid(candidate: unknown): void {
  let caught: unknown = null;
  try {
    validateHandMarkInput(candidate as HandMarkInput);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(StitchedError);
  expect(caught).toMatchObject({ code: "invalid-hand-mark" });
}

function serializedBytes(candidate: HandMarkInput): number {
  return new TextEncoder().encode(JSON.stringify(candidate)).length;
}

describe("validateHandMarkInput box bounds", () => {
  it("accepts the smallest and largest boxes", () => {
    expect(() =>
      validateHandMarkInput(mark({ width: 10, height: 10, strokes: [[0, 0, 10, 10, 5, 5]] })),
    ).not.toThrow();
    expect(() =>
      validateHandMarkInput(mark({ width: 2000, height: 100, strokes: [[0, 0, 2000, 100, 10, 10]] })),
    ).not.toThrow();
    expect(() =>
      validateHandMarkInput(mark({ width: 100, height: 5, strokes: [[0, 0, 100, 5, 50, 2]] })),
    ).not.toThrow();
  });

  it("rejects width 9 and 2001, height 4", () => {
    expectInvalid(mark({ width: 9 }));
    expectInvalid(mark({ width: 2001 }));
    expectInvalid(mark({ height: 4 }));
  });

  it("rejects zero, negative, NaN and infinite sides", () => {
    expectInvalid(mark({ width: 0 }));
    expectInvalid(mark({ width: -10 }));
    expectInvalid(mark({ width: Number.NaN }));
    expectInvalid(mark({ width: Number.POSITIVE_INFINITY }));
    expectInvalid(mark({ height: 0 }));
    expectInvalid(mark({ height: Number.NaN }));
  });

  it("accepts aspect exactly 20 both ways and rejects 21", () => {
    // 2000/100 = 20 across; 100/2000 = 20 down.
    expect(() =>
      validateHandMarkInput(mark({ width: 2000, height: 100, strokes: [[0, 0, 2000, 100, 10, 10]] })),
    ).not.toThrow();
    expect(() =>
      validateHandMarkInput(mark({ width: 100, height: 2000, strokes: [[0, 0, 100, 2000, 10, 10]] })),
    ).not.toThrow();
    // 2100-cap sides: 2000/95 > 20 across; 95/2000 > 20 down.
    expectInvalid(mark({ width: 2000, height: 95 }));
    expectInvalid(mark({ width: 95, height: 2000 }));
  });
});

describe("validateHandMarkInput strokes", () => {
  const stroke = [10, 10, 60, 10, 60, 30, 10, 30];

  it("accepts 1 and 6 strokes, rejects 0 and 7", () => {
    expect(() => validateHandMarkInput(mark({ strokes: [stroke] }))).not.toThrow();
    expect(() =>
      validateHandMarkInput(
        mark({ strokes: [stroke, stroke, stroke, stroke, stroke, stroke] }),
      ),
    ).not.toThrow();
    expectInvalid(mark({ strokes: [] }));
    expectInvalid(mark({ strokes: [stroke, stroke, stroke, stroke, stroke, stroke, stroke] }));
  });

  it("rejects a stroke of 4 numbers and an odd-length stroke", () => {
    expectInvalid(mark({ strokes: [[1, 2, 3, 4]] }));
    expectInvalid(mark({ strokes: [[10, 10, 60, 10, 60, 30, 10]] }));
  });

  it("rejects NaN, Infinity and non-number points", () => {
    expectInvalid(mark({ strokes: [[10, 10, Number.NaN, 10, 20, 20]] }));
    expectInvalid(mark({ strokes: [[10, 10, Number.POSITIVE_INFINITY, 10, 20, 20]] }));
    expectInvalid(mark({ strokes: [[10, 10, "60" as unknown as number, 10, 20, 20]] }));
  });

  it("rejects non-object marks and malformed stroke containers", () => {
    expectInvalid(null);
    expectInvalid("mark");
    expectInvalid(42);
    expectInvalid([]);
    expectInvalid(mark({ strokes: "nope" as unknown as number[][] }));
    expectInvalid(mark({ strokes: [42 as unknown as number[]] }));
  });
});

describe("validateHandMarkInput point bounds", () => {
  it("accepts points exactly at limit + 0.05 and -0.05, rejects limit + 0.06", () => {
    // width 200 / height 70: x ceiling 200.05, y ceiling 70.05.
    expect(() =>
      validateHandMarkInput(mark({ strokes: [[-0.05, -0.05, 200.05, 70.05, 10, 10]] })),
    ).not.toThrow();
    expectInvalid(mark({ strokes: [[200.06, 10, 20, 10, 20, 20]] }));
    expectInvalid(mark({ strokes: [[10, 70.06, 20, 10, 20, 20]] }));
    expectInvalid(mark({ strokes: [[-0.06, 10, 20, 10, 20, 20]] }));
    expectInvalid(mark({ strokes: [[201, 10, 20, 10, 20, 20]] }));
    expectInvalid(mark({ strokes: [[10, -1, 20, 10, 20, 20]] }));
  });
});

describe("validateHandMarkInput serialised size", () => {
  it("accepts at most 12 KB and rejects beyond it", () => {
    const pairs: number[] = [];
    // Grow one stroke until the serialised mark crosses the cap, then
    // step back to the largest fitting stroke.
    while (
      serializedBytes(mark({ strokes: [[...pairs, 100.5, 35.5]] })) <=
      HAND_MARK_MAX_SERIALIZED_BYTES
    ) {
      pairs.push(100.5, 35.5);
    }
    const fitting = mark({ strokes: [[...pairs]] });
    expect(serializedBytes(fitting)).toBeLessThanOrEqual(HAND_MARK_MAX_SERIALIZED_BYTES);
    expect(() => validateHandMarkInput(fitting)).not.toThrow();

    const over = mark({ strokes: [[...pairs, 100.5, 35.5]] });
    expect(serializedBytes(over)).toBeGreaterThan(HAND_MARK_MAX_SERIALIZED_BYTES);
    expect(serializedBytes(over)).toBeGreaterThan(12 * 1024);
    expectInvalid(over);
  });
});
