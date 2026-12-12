import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import {
  claimPreferencesToSave,
  isDefaultEmailPreferences,
  isPausedOn,
  lineWindowMissing,
  localDateIso,
  pauseForAMonth,
  sameEmailPreferences,
} from "./prefs";

function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
  return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
}

describe("letters prefs helpers", () => {
  it("detects the all-off default and field equality", () => {
    expect(isDefaultEmailPreferences(prefs())).toBe(true);
    expect(isDefaultEmailPreferences(prefs({ digest: true }))).toBe(false);
    expect(sameEmailPreferences(prefs({ invites: true }), prefs({ invites: true }))).toBe(true);
    expect(
      sameEmailPreferences(
        prefs({ lineCadence: "daily", lineWindow: "morning" }),
        prefs({ lineCadence: "daily", lineWindow: "evening" }),
      ),
    ).toBe(false);
  });

  it("pauses thirty local days on, across month ends", () => {
    expect(pauseForAMonth(new Date(2026, 0, 15))).toBe("2026-02-14");
    expect(pauseForAMonth(new Date(2026, 11, 20))).toBe("2027-01-19");
    expect(localDateIso(new Date(2026, 5, 3, 23, 59))).toBe("2026-06-03");
  });

  it("reads a pause as running until its day, inclusive", () => {
    const paused = prefs({ pausedUntil: "2026-06-10" });
    expect(isPausedOn(paused, "2026-06-09")).toBe(true);
    expect(isPausedOn(paused, "2026-06-10")).toBe(true);
    expect(isPausedOn(paused, "2026-06-11")).toBe(false);
    expect(isPausedOn(prefs(), "2026-06-10")).toBe(false);
  });

  it("never saves a windowless line tick from the claim offer", () => {
    const ticked = prefs({ lineCadence: "weekly", digest: true });
    expect(lineWindowMissing(ticked)).toBe(true);
    expect(claimPreferencesToSave(ticked)).toEqual(
      prefs({ lineCadence: "off", digest: true }),
    );
    const chosen = prefs({
      lineCadence: "daily",
      lineWindow: "evening",
      digest: true,
    });
    expect(lineWindowMissing(chosen)).toBe(false);
    expect(claimPreferencesToSave(chosen)).toEqual(chosen);
  });
});
