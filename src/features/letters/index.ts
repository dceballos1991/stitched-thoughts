// Letters surfaces (plan 21 WP-D): the /me preference centre and
// the claim-screen offer, self-contained so the integrator mounts
// them without this package touching /me or the claim dialog.
export {
  LetterPreferences,
  type LetterPreferencesProps,
} from "./letter-preferences";
export { ClaimLettersOffer } from "./claim-letters-offer";
export {
  claimPreferencesToSave,
  isDefaultEmailPreferences,
  isPausedOn,
  lineWindowMissing,
  localDateIso,
  pauseForAMonth,
  sameEmailPreferences,
} from "./prefs";
