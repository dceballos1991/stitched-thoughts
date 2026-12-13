import { describe, expect, it } from "vitest";
import {
  isEuropeanTimezone,
  normalizeCountryCode,
  prechecksWeeklyLetter,
  resolveSignupWeeklyDefault,
} from "./signup-region";

// W13 (founder 2026-12-12): the weekly box starts pre-checked
// except in the EU/EEA, the UK and Switzerland, where it starts
// unchecked. The country signal is Vercel's x-vercel-ip-country
// header server-side; the browser timezone is the client
// fallback when no header arrived (sim/local).

const EU27 = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE",
  "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT",
  "RO", "SK", "SI", "ES", "SE",
];

describe("prechecksWeeklyLetter (W13 country list)", () => {
  it("starts unchecked across the 27 EU states", () => {
    expect(EU27).toHaveLength(27);
    for (const code of EU27) {
      expect(prechecksWeeklyLetter(code), code).toBe(false);
    }
  });

  it("starts unchecked in the EEA non-EU states, the UK and Switzerland", () => {
    for (const code of ["IS", "LI", "NO", "GB", "UK", "CH"]) {
      expect(prechecksWeeklyLetter(code), code).toBe(false);
    }
  });

  it("starts pre-checked for known countries outside the region", () => {
    for (const code of ["US", "CA", "MX", "JP", "AU", "NZ", "BR", "IN", "ZA"]) {
      expect(prechecksWeeklyLetter(code), code).toBe(true);
    }
  });

  it("reads country codes case-insensitively and trims whitespace", () => {
    expect(prechecksWeeklyLetter("de")).toBe(false);
    expect(prechecksWeeklyLetter(" Gb ")).toBe(false);
    expect(prechecksWeeklyLetter("us")).toBe(true);
  });

  it("treats an unknown country as the safe default: unchecked", () => {
    expect(prechecksWeeklyLetter(null)).toBe(false);
    expect(prechecksWeeklyLetter("")).toBe(false);
    expect(prechecksWeeklyLetter("  ")).toBe(false);
    expect(prechecksWeeklyLetter("XX")).toBe(false);
    expect(prechecksWeeklyLetter("DEU")).toBe(false);
    expect(prechecksWeeklyLetter("D1")).toBe(false);
  });
});

describe("normalizeCountryCode", () => {
  it("keeps a valid code uppercased", () => {
    expect(normalizeCountryCode("de")).toBe("DE");
    expect(normalizeCountryCode(" US ")).toBe("US");
  });

  it("returns null for every unknown shape", () => {
    expect(normalizeCountryCode(null)).toBeNull();
    expect(normalizeCountryCode(undefined)).toBeNull();
    expect(normalizeCountryCode("")).toBeNull();
    expect(normalizeCountryCode("XX")).toBeNull();
    expect(normalizeCountryCode("xx")).toBeNull();
    expect(normalizeCountryCode("USA")).toBeNull();
    expect(normalizeCountryCode("1A")).toBeNull();
  });
});

describe("isEuropeanTimezone (W13 fallback zones)", () => {
  it("covers every Europe/* zone", () => {
    for (const zone of [
      "Europe/London",
      "Europe/Berlin",
      "Europe/Rome",
      "Europe/Paris",
      "Europe/Zurich",
      "Europe/Oslo",
      "Europe/Athens",
      "Europe/Lisbon",
    ]) {
      expect(isEuropeanTimezone(zone), zone).toBe(true);
    }
  });

  it("covers the four Atlantic zones in the region", () => {
    for (const zone of [
      "Atlantic/Reykjavik",
      "Atlantic/Canary",
      "Atlantic/Madeira",
      "Atlantic/Faroe",
    ]) {
      expect(isEuropeanTimezone(zone), zone).toBe(true);
    }
  });

  it("leaves other zones outside the region", () => {
    for (const zone of [
      "America/New_York",
      "America/Los_Angeles",
      "America/Santiago",
      "Asia/Tokyo",
      "Australia/Sydney",
      "Africa/Cairo",
      "Atlantic/Azores",
      "UTC",
    ]) {
      expect(isEuropeanTimezone(zone), zone).toBe(false);
    }
  });

  it("reads an absent zone as not European (unknown is the resolver's call)", () => {
    expect(isEuropeanTimezone(null)).toBe(false);
    expect(isEuropeanTimezone(undefined)).toBe(false);
    expect(isEuropeanTimezone("")).toBe(false);
    expect(isEuropeanTimezone("  ")).toBe(false);
  });
});

describe("resolveSignupWeeklyDefault", () => {
  it("lets a known country decide by ip, over any timezone", () => {
    expect(resolveSignupWeeklyDefault("DE", "America/New_York")).toEqual({
      defaultChecked: false,
      regionBasis: "ip",
    });
    expect(resolveSignupWeeklyDefault("US", "Europe/Berlin")).toEqual({
      defaultChecked: true,
      regionBasis: "ip",
    });
    expect(resolveSignupWeeklyDefault("ch", null)).toEqual({
      defaultChecked: false,
      regionBasis: "ip",
    });
  });

  it("falls back to the browser timezone when the country is unknown", () => {
    expect(resolveSignupWeeklyDefault(null, "Europe/Berlin")).toEqual({
      defaultChecked: false,
      regionBasis: "timezone",
    });
    expect(resolveSignupWeeklyDefault(null, "Atlantic/Canary")).toEqual({
      defaultChecked: false,
      regionBasis: "timezone",
    });
    expect(resolveSignupWeeklyDefault("XX", "America/Chicago")).toEqual({
      defaultChecked: true,
      regionBasis: "timezone",
    });
    expect(resolveSignupWeeklyDefault("", "Asia/Tokyo")).toEqual({
      defaultChecked: true,
      regionBasis: "timezone",
    });
  });

  it("starts unchecked with basis unknown when neither signal exists", () => {
    const unknown = { defaultChecked: false, regionBasis: "unknown" } as const;
    expect(resolveSignupWeeklyDefault(null, null)).toEqual(unknown);
    expect(resolveSignupWeeklyDefault(null, undefined)).toEqual(unknown);
    expect(resolveSignupWeeklyDefault(null, "")).toEqual(unknown);
    expect(resolveSignupWeeklyDefault("XX", "  ")).toEqual(unknown);
    expect(resolveSignupWeeklyDefault(undefined, undefined)).toEqual(unknown);
  });
});
