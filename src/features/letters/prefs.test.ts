import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import {
  SIGNUP_DEFAULT_LETTERS,
  isPausedOn,
  lineWindowMissing,
  localDateIso,
  pauseForAMonth,
  presentedSignupDefault,
  sameEmailPreferences,
  signupEmailPreferences,
} from "./prefs";

function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
  return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
}

describe("letters prefs helpers", () => {
  it("detects field equality", () => {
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

  it("reads a windowless line tick as missing its window", () => {
    expect(lineWindowMissing(prefs({ lineCadence: "weekly" }))).toBe(true);
    expect(
      lineWindowMissing(prefs({ lineCadence: "daily", lineWindow: "evening" })),
    ).toBe(false);
    expect(lineWindowMissing(prefs())).toBe(false);
  });
});

describe("signup letters (G1 amended 2026-12-12)", () => {
  it("opens weekly pre-checked and daily unticked outside the W13 region", () => {
    expect(SIGNUP_DEFAULT_LETTERS).toEqual({ weekly: true, daily: false });
  });

  // W13: the presented opening state follows the region — a
  // known country decides by ip, the browser timezone decides
  // when no header arrived, and neither signal starts unchecked.
  it("presents the weekly default the region resolves", () => {
    expect(presentedSignupDefault("DE", "America/New_York")).toEqual({
      letters: { weekly: false, daily: false },
      defaultChecked: false,
      regionBasis: "ip",
    });
    expect(presentedSignupDefault("GB", null)).toEqual({
      letters: { weekly: false, daily: false },
      defaultChecked: false,
      regionBasis: "ip",
    });
    expect(presentedSignupDefault("US", "Europe/Berlin")).toEqual({
      letters: { weekly: true, daily: false },
      defaultChecked: true,
      regionBasis: "ip",
    });
    expect(presentedSignupDefault(null, "Europe/Berlin")).toEqual({
      letters: { weekly: false, daily: false },
      defaultChecked: false,
      regionBasis: "timezone",
    });
    expect(presentedSignupDefault(null, "Atlantic/Reykjavik")).toEqual({
      letters: { weekly: false, daily: false },
      defaultChecked: false,
      regionBasis: "timezone",
    });
    expect(presentedSignupDefault(null, "America/New_York")).toEqual({
      letters: { weekly: true, daily: false },
      defaultChecked: true,
      regionBasis: "timezone",
    });
    expect(presentedSignupDefault(null, null)).toEqual({
      letters: { weekly: false, daily: false },
      defaultChecked: false,
      regionBasis: "unknown",
    });
    expect(presentedSignupDefault("XX", undefined)).toEqual({
      letters: { weekly: false, daily: false },
      defaultChecked: false,
      regionBasis: "unknown",
    });
  });

  it("maps the submitted boxes to the recorded preferences", () => {
    // Claim with defaults: weekly recorded, windowless.
    expect(signupEmailPreferences({ weekly: true, daily: false })).toEqual(
      prefs({ lineCadence: "weekly" }),
    );
    // Both ticked is daily (daily includes the weekly letter).
    expect(signupEmailPreferences({ weekly: true, daily: true })).toEqual(
      prefs({ lineCadence: "daily" }),
    );
    expect(signupEmailPreferences({ weekly: false, daily: true })).toEqual(
      prefs({ lineCadence: "daily" }),
    );
    // Neither ticked is the all-off default: nothing recorded.
    expect(signupEmailPreferences({ weekly: false, daily: false })).toEqual(
      DEFAULT_EMAIL_PREFERENCES,
    );
  });
});
