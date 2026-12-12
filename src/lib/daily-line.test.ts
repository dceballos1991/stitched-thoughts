import { describe, expect, it } from "vitest";
import {
  DAILY_LINE_TABLES,
  dailyLineForSpoolDay,
  resolveDailyLineById,
} from "./daily-line";

// Plan 21 integrator seam: the server copy of the daily-line tables
// (plan 18's DB table is unbuilt) must match the simulator's values
// exactly, by id and by spool day, so letters quote the same line
// the app shows.

describe("server daily-line tables", () => {
  it("carries the full en/es/ja tables", () => {
    expect(DAILY_LINE_TABLES.en).toHaveLength(42);
    expect(DAILY_LINE_TABLES.es).toHaveLength(28);
    expect(DAILY_LINE_TABLES.ja).toHaveLength(28);
    expect(DAILY_LINE_TABLES.en?.[0]).toBe("the ferry was late again, and");
  });

  it("resolves ids and spool days to the same words", () => {
    expect(resolveDailyLineById("en-000")).toEqual({
      id: "en-000",
      text: "the ferry was late again, and",
      lang: "en",
    });
    expect(resolveDailyLineById("en-999")).toBeNull();
    const line = dailyLineForSpoolDay("2026-06-01", ["en"]);
    expect(line?.date).toBe("2026-06-01");
    expect(resolveDailyLineById(line?.id)?.text).toBe(line?.text);
    expect(dailyLineForSpoolDay("not-a-date", ["en"])).toBeNull();
  });

  it("falls back to the English table for unknown shards", () => {
    const line = dailyLineForSpoolDay("2026-06-01", ["fr"]);
    expect(line?.lang).toBe("en");
  });
});
