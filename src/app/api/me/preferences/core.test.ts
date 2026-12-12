import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import {
  PreferenceValidationError,
  localeFromAcceptLanguage,
  parseEmailPreferences,
  parsePreferenceSaveBody,
  preferenceChangeKinds,
} from "./core";

function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
  return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
}

function thrownField(fn: () => unknown): string | null {
  try {
    fn();
  } catch (error) {
    if (error instanceof PreferenceValidationError) {
      return error.field;
    }
    throw error;
  }
  return null;
}

describe("parseEmailPreferences", () => {
  it("accepts the all-off default", () => {
    expect(parseEmailPreferences(prefs())).toEqual(prefs());
  });

  it("refuses a line cadence without a chosen window, writing nothing", () => {
    expect(
      thrownField(() =>
        parseEmailPreferences(prefs({ lineCadence: "weekly" })),
      ),
    ).toBe("lineWindow");
    expect(
      thrownField(() =>
        parseEmailPreferences(prefs({ lineCadence: "daily", lineWindow: null })),
      ),
    ).toBe("lineWindow");
  });

  it("normalises the window away while the cadence is off", () => {
    expect(
      parseEmailPreferences(
        prefs({ lineCadence: "off", lineWindow: "morning" }),
      ),
    ).toEqual(prefs());
  });

  it("rejects wrong types, unknown cadences, and unreal pause dates", () => {
    expect(
      thrownField(() =>
        parseEmailPreferences({ ...prefs(), lineCadence: "monthly" }),
      ),
    ).not.toBeNull();
    expect(
      thrownField(() =>
        parseEmailPreferences({ ...prefs(), digest: "yes" }),
      ),
    ).not.toBeNull();
    expect(
      thrownField(() =>
        parseEmailPreferences(prefs({ pausedUntil: "2026-02-30" })),
      ),
    ).toBe("pausedUntil");
    expect(
      thrownField(() =>
        parseEmailPreferences(prefs({ pausedUntil: "2026-2-3" })),
      ),
    ).toBe("pausedUntil");
    expect(
      parseEmailPreferences(prefs({ pausedUntil: "2026-02-28" })).pausedUntil,
    ).toBe("2026-02-28");
  });
});

describe("parsePreferenceSaveBody", () => {
  it("takes a bare preferences object as a centre save", () => {
    const parsed = parsePreferenceSaveBody(prefs({ digest: true }));
    expect(parsed.source).toBe("preference-centre");
    expect(parsed.prefs.digest).toBe(true);
  });

  it("takes the claim source and refuses every other source", () => {
    expect(
      parsePreferenceSaveBody({ prefs: prefs(), source: "claim" }).source,
    ).toBe("claim");
    expect(
      thrownField(() =>
        parsePreferenceSaveBody({ prefs: prefs(), source: "one-click" }),
      ),
    ).toBe("source");
    expect(
      thrownField(() =>
        parsePreferenceSaveBody({ prefs: prefs(), source: "unsubscribe-link" }),
      ),
    ).toBe("source");
    expect(thrownField(() => parsePreferenceSaveBody(null))).toBe("prefs");
    expect(thrownField(() => parsePreferenceSaveBody("letters"))).toBe("prefs");
  });
});

describe("localeFromAcceptLanguage", () => {
  it("keeps the primary subtag and defaults to English", () => {
    expect(localeFromAcceptLanguage("es-ES,es;q=0.9")).toBe("es");
    expect(localeFromAcceptLanguage("JA-jp")).toBe("ja");
    expect(localeFromAcceptLanguage("fr")).toBe("fr");
    expect(localeFromAcceptLanguage(null)).toBe("en");
    expect(localeFromAcceptLanguage("*")).toBe("en");
    expect(localeFromAcceptLanguage("")).toBe("en");
  });
});

describe("preferenceChangeKinds", () => {
  it("names each changed stream once, in stream order", () => {
    expect(preferenceChangeKinds(prefs(), prefs())).toEqual([]);
    expect(
      preferenceChangeKinds(prefs(), prefs({ digest: true, invites: true })),
    ).toEqual(["digest", "invites"]);
    expect(
      preferenceChangeKinds(
        prefs({ lineCadence: "weekly", lineWindow: "morning" }),
        prefs({ lineCadence: "weekly", lineWindow: "evening" }),
      ),
    ).toEqual(["line"]);
    expect(
      preferenceChangeKinds(
        prefs({ lineCadence: "daily", lineWindow: "morning" }),
        prefs(),
      ),
    ).toEqual(["line"]);
  });

  it("names the pause outcome last", () => {
    expect(
      preferenceChangeKinds(prefs(), prefs({ pausedUntil: "2027-01-01" })),
    ).toEqual(["paused"]);
    expect(
      preferenceChangeKinds(
        prefs({ pausedUntil: "2027-01-01" }),
        prefs({ digest: true }),
      ),
    ).toEqual(["digest", "resumed"]);
  });
});
