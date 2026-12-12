import { describe, expect, it } from "vitest";
import {
  dateKeyOf,
  isoMinute,
  signedOutViewer,
  viewerReadLanguages,
} from "./serialize";

// Plan 06 unit scope for serialize helpers: minute truncation on
// every serialised time (R8/D-37) and reader-language normalisation
// ([] = all languages, primaries only).
describe("serialised times", () => {
  it("truncates seconds and milliseconds to the minute", () => {
    expect(isoMinute(new Date("2026-06-10T12:34:56.789Z"))).toBe(
      "2026-06-10T12:34:00.000Z",
    );
    expect(isoMinute("2026-06-10T12:34:00.000Z")).toBe("2026-06-10T12:34:00.000Z");
  });

  it("reads date keys from strings and Dates alike", () => {
    expect(dateKeyOf("2026-06-10")).toBe("2026-06-10");
    expect(dateKeyOf(new Date("2026-06-10T00:00:00.000Z"))).toBe("2026-06-10");
  });
});

describe("viewer read languages", () => {
  it("keeps [] as all languages", () => {
    expect(viewerReadLanguages(signedOutViewer())).toEqual([]);
    expect(viewerReadLanguages(signedOutViewer(["en-US", "fr"]))).toEqual([
      "en",
      "fr",
    ]);
  });
});
