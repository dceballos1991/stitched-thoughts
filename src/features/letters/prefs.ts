import { DEFAULT_EMAIL_PREFERENCES, signupCadence } from "@/domain/rules";
import type { EmailPreferences, SignupLetters } from "@/domain/types";
import {
  resolveSignupWeeklyDefault,
  type SignupRegionBasis,
} from "@/lib/email/signup-region";

// Pure preference helpers for the letters surfaces (plan 21 WP-D).
// No React, no I/O: the centre and the claim offer share the same
// date and shape rules so the two surfaces can never disagree on
// what a pause or a windowless line tick means.

/** Field-by-field equality (the centre's dirty check). */
export function sameEmailPreferences(
  a: EmailPreferences,
  b: EmailPreferences,
): boolean {
  return (
    a.lineCadence === b.lineCadence &&
    a.lineWindow === b.lineWindow &&
    a.digest === b.digest &&
    a.invites === b.invites &&
    a.boundMonth === b.boundMonth &&
    a.productNotes === b.productNotes &&
    a.pausedUntil === b.pausedUntil
  );
}

/**
 * The claim-screen boxes outside the W13 region (G1 amended
 * 2026-12-12, W13 same day): the weekly letter pre-checked, the
 * daily line unticked — the one screen where a stream may be
 * preselected. Inside the EU/EEA, the UK and Switzerland the
 * weekly box starts unticked instead; the dialog opens through
 * `presentedSignupDefault`, which resolves the region from the
 * server country header with the browser timezone as fallback.
 * The claim submits the boxes with the pen name; the consent
 * ledger records them as source "signup".
 */
export const SIGNUP_DEFAULT_LETTERS: SignupLetters = {
  weekly: true,
  daily: false,
};

/**
 * The claim-screen opening state as presented to this visitor
 * (W13): `letters` is the boxes' initial value (weekly per the
 * region resolution, daily always unticked), and
 * `defaultChecked` / `regionBasis` say how that weekly default
 * was decided — the claim sends them so the ledger stamps them
 * on the signup grant. `country` is the Vercel
 * `x-vercel-ip-country` value the server passed down (null when
 * no header arrived, e.g. sim/local); `timeZone` is the browser
 * zone, the fallback when the country is unknown.
 */
export function presentedSignupDefault(
  country: string | null,
  timeZone: string | null | undefined,
): {
  letters: SignupLetters;
  defaultChecked: boolean;
  regionBasis: SignupRegionBasis;
} {
  const resolved = resolveSignupWeeklyDefault(country, timeZone);
  return {
    letters: { weekly: resolved.defaultChecked, daily: false },
    defaultChecked: resolved.defaultChecked,
    regionBasis: resolved.regionBasis,
  };
}

/**
 * The preferences a claim-screen submission records: the chosen
 * cadence (both boxes ticked is daily; see `signupCadence`) with
 * no window chosen — the writer picks morning or evening on
 * their page. Neither box ticked is the all-off default and
 * records no consent.
 */
export function signupEmailPreferences(
  letters: SignupLetters,
): EmailPreferences {
  return {
    ...DEFAULT_EMAIL_PREFERENCES,
    lineCadence: signupCadence(letters),
  };
}

/** A local calendar date as YYYY-MM-DD in this device's timezone. */
export function localDateIso(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** One month of quiet, thirty local days on (growth plan: pause for
 * a month). Calendar arithmetic, so month ends and DST never drift
 * the day count. */
export function pauseForAMonth(from: Date): string {
  const target = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 30);
  return localDateIso(target);
}

/** True while a pause is still running on `todayIso` (a local spool
 * day). An elapsed pause reads as not paused; consent is untouched
 * either way. */
export function isPausedOn(prefs: EmailPreferences, todayIso: string): boolean {
  return prefs.pausedUntil !== null && prefs.pausedUntil >= todayIso;
}

/** The line letter needs a writer-chosen window before the
 * preference centre can save it (G1: no preselected window, and
 * the centre refuses to guess). A signup grant arrives windowless
 * by design; the writer chooses here on their page. */
export function lineWindowMissing(prefs: EmailPreferences): boolean {
  return prefs.lineCadence !== "off" && prefs.lineWindow === null;
}
