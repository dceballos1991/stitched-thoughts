// Signup letters region (W13, founder 2026-12-12): the weekly
// letter box at pen-name claim starts pre-checked everywhere
// EXCEPT the EU/EEA, the UK and Switzerland, where pre-ticked
// boxes are not valid consent, so it starts unchecked there.
// Daily stays unchecked for everyone (see `SignupLetters`).
//
// Pure functions only — no I/O, no React — so the server (which
// reads Vercel's `x-vercel-ip-country` header), the claim dialog
// (which falls back to the browser timezone when no header
// arrived, e.g. sim/local) and the consent ledger all resolve
// the same default through this one module. Callers record the
// resolved `defaultChecked` + `regionBasis` on the signup grant
// row (country code ok, never a raw IP).

/** How the presented weekly default was determined. */
export type SignupRegionBasis = "ip" | "timezone" | "unknown";

/** The resolved opening state of the weekly box at claim. */
export type ResolvedSignupDefault = {
  defaultChecked: boolean;
  regionBasis: SignupRegionBasis;
};

// The 27 EU states plus the non-EU EEA states (IS, LI, NO), the
// UK (GB; "UK" accepted as the reserved alias) and Switzerland
// (CH): the W13 no-pre-tick set, ISO 3166-1 alpha-2.
const NO_PRETICK_COUNTRIES: ReadonlySet<string> = new Set([
  // EU27
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE",
  "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT",
  "RO", "SK", "SI", "ES", "SE",
  // EEA (non-EU) + UK + CH
  "IS", "LI", "NO", "GB", "UK", "CH",
]);

/**
 * Normalise a country value (the `x-vercel-ip-country` header or
 * a caller-supplied code) to an uppercase alpha-2 code, or null
 * when unknown: missing, blank, not two letters, or Vercel's
 * "XX" unknown marker. Unknown means "no country signal" — the
 * caller falls back to the timezone, never to a guess.
 */
export function normalizeCountryCode(
  country: string | null | undefined,
): string | null {
  const code = country?.trim().toUpperCase() ?? "";
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") {
    return null;
  }
  return code;
}

/**
 * Whether the weekly box starts pre-checked for a visitor in
 * `country` (W13): false across the EU/EEA, the UK and
 * Switzerland; true for every other known country. An unknown
 * country (null) returns false, the safe default — callers that
 * hold a timezone fallback resolve through
 * `resolveSignupWeeklyDefault` instead of calling this directly
 * with null, so "unknown" never silently reads as "elsewhere".
 */
export function prechecksWeeklyLetter(country: string | null): boolean {
  const code = normalizeCountryCode(country);
  if (code === null) {
    return false;
  }
  return !NO_PRETICK_COUNTRIES.has(code);
}

// IANA zones outside the `Europe/` prefix that still sit in the
// W13 region: Iceland, the Canaries, Madeira and the Faroes.
const EUROPEAN_TIMEZONES: ReadonlySet<string> = new Set([
  "Atlantic/Reykjavik",
  "Atlantic/Canary",
  "Atlantic/Madeira",
  "Atlantic/Faroe",
]);

/**
 * Whether an IANA timezone sits in the W13 region: any
 * `Europe/*` zone, plus Atlantic/Reykjavik, Atlantic/Canary,
 * Atlantic/Madeira and Atlantic/Faroe. Matching is
 * case-insensitive (browser zones arrive canonically cased).
 * An absent or blank zone is not European — and not anything
 * else either; `resolveSignupWeeklyDefault` owns the unknown
 * case.
 */
export function isEuropeanTimezone(
  timeZone: string | null | undefined,
): boolean {
  const zone = timeZone?.trim() ?? "";
  if (zone === "") {
    return false;
  }
  const lower = zone.toLowerCase();
  if (lower.startsWith("europe/")) {
    return true;
  }
  for (const european of EUROPEAN_TIMEZONES) {
    if (lower === european.toLowerCase()) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the presented weekly default (W13): a known country
 * decides by IP (`regionBasis: "ip"`, the server header);
 * without one, a known browser timezone decides
 * (`regionBasis: "timezone"` — European zones start unchecked,
 * all others pre-checked); with neither signal the safe
 * default holds: unchecked, `regionBasis: "unknown"`.
 */
export function resolveSignupWeeklyDefault(
  country: string | null | undefined,
  timeZone: string | null | undefined,
): ResolvedSignupDefault {
  const code = normalizeCountryCode(country);
  if (code !== null) {
    return {
      defaultChecked: prechecksWeeklyLetter(code),
      regionBasis: "ip",
    };
  }
  const zone = timeZone?.trim() ?? "";
  if (zone !== "") {
    return {
      defaultChecked: !isEuropeanTimezone(zone),
      regionBasis: "timezone",
    };
  }
  return { defaultChecked: false, regionBasis: "unknown" };
}
