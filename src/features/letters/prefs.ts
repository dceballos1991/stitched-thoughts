import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";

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

/** The all-off default, unticked everywhere (plan 21, G1). */
export function isDefaultEmailPreferences(prefs: EmailPreferences): boolean {
  return sameEmailPreferences(prefs, DEFAULT_EMAIL_PREFERENCES);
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

/** The line letter needs a writer-chosen window before it can save
 * (G1: no preselected window, and the server refuses to guess). */
export function lineWindowMissing(prefs: EmailPreferences): boolean {
  return prefs.lineCadence !== "off" && prefs.lineWindow === null;
}

/**
 * What the claim screen may save after a successful claim. A ticked
 * line letter with no chosen window saves as off: the writer left
 * the choice open, and no window is ever guessed for them. Letters
 * never block a claim; this only shapes the optional save.
 */
export function claimPreferencesToSave(
  prefs: EmailPreferences,
): EmailPreferences {
  if (!lineWindowMissing(prefs)) {
    return { ...prefs };
  }
  return { ...prefs, lineCadence: "off", lineWindow: null };
}
