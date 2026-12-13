"use server";

import { StitchedError } from "@/data/errors";
import {
  COMMON_LANGUAGES,
  DEFAULT_EMAIL_PREFERENCES,
  normalizePenName,
  normalizeReadLanguages,
  penNameSkeleton,
  signupCadence,
  validatePenName,
} from "@/domain/rules";
import type { SignupLetters } from "@/domain/types";
import {
  localeFromAcceptLanguage,
  resolveGrantHmacForWriter,
  setPreferences,
  signupConsentMetadata,
} from "@/lib/email/consent";
import {
  normalizeCountryCode,
  prechecksWeeklyLetter,
  type ResolvedSignupDefault,
} from "@/lib/email/signup-region";
import { ipSubject, rateLimitAllow, rateLimitRecord } from "@/lib/rate-limit";
import { authSql, getClientIp } from "./core";
import {
  getFreshSession,
  isValidTimezone,
  setWriterGuc,
} from "./require-writer";
import { verifyTurnstile } from "./turnstile";

// Pen-name claim + availability (D-12, D-16, D-23..D-25): this file
// owns the claimPenName and checkPenNameAvailability Server
// Actions. Claim is one transaction through the 02b
// create_writer_profile definer (the definer stamps
// age_attested_at itself; the gate here is the literal-true
// attestation). Skeleton uniqueness — including deleted
// tombstones — is the race guard. Immutable thereafter; no rename
// path exists.

const TERMS_VERSION = "v1";
const RESPONSE_PAD_MS = 300;

export type ClaimPenNameInput = {
  penName: string;
  timezone: string;
  readLanguages: string[];
  acceptTerms: boolean;
  ageAttestation: boolean;
  turnstileToken: string;
  /**
   * The claim-screen letters boxes (G1 amended 2026-12-12):
   * weekly pre-checked, daily unticked at the dialog — except
   * in the EU/EEA, UK and Switzerland, where weekly starts
   * unticked too (W13). Recorded through the consent ledger as
   * source "signup" once the pen name claims; both ticked is
   * daily (which includes the weekly letter); neither ticked
   * records nothing. Omitted is neither.
   */
  letters?: SignupLetters;
  /**
   * How the presented weekly default was decided (W13), as the
   * dialog resolved it (server country header, else browser
   * timezone). Stamped on the signup grant's ledger metadata;
   * this action's own `x-vercel-ip-country` read, when it
   * resolves, overrides the copy. Omitted stamps unknown.
   */
  region?: {
    defaultChecked: boolean;
    regionBasis: "ip" | "timezone" | "unknown";
  };
};

const LANGUAGE_SET: ReadonlySet<string> = new Set(COMMON_LANGUAGES);

async function padToFloor(startedAt: number): Promise<void> {
  const elapsed = Date.now() - startedAt;
  if (elapsed < RESPONSE_PAD_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, RESPONSE_PAD_MS - elapsed),
    );
  }
}

async function resolveHeaders(headers?: Headers): Promise<Headers> {
  if (headers) return headers;
  const { headers: nextHeaders } = await import("next/headers");
  return nextHeaders();
}

/** Literal-true attestations or `not-allowed` (no row is created). */
function assertAttestations(input: {
  acceptTerms?: unknown;
  ageAttestation?: unknown;
}): void {
  if (input.acceptTerms !== true || input.ageAttestation !== true) {
    throw new StitchedError("not-allowed");
  }
}

/**
 * The region verdict the signup grant stamps (W13): this
 * action's own `x-vercel-ip-country` read decides by ip when it
 * resolves (the server answer is authoritative over the
 * client's copy, and the normalised country rides along — code
 * only, never an IP). Without a header (local/tests) the
 * client's timezone verdict is accepted as sent; an ip claim
 * without a header cannot be verified and collapses to the
 * unknown safe default, as does an omitted or malformed region.
 */
function signupLedgerRegion(
  input: ClaimPenNameInput,
  headers: Headers,
): ResolvedSignupDefault & { country?: string | null } {
  const country = normalizeCountryCode(
    headers.get("x-vercel-ip-country"),
  );
  if (country !== null) {
    return {
      defaultChecked: prechecksWeeklyLetter(country),
      regionBasis: "ip",
      country,
    };
  }
  if (input.region?.regionBasis === "timezone") {
    return {
      defaultChecked: input.region.defaultChecked === true,
      regionBasis: "timezone",
    };
  }
  return { defaultChecked: false, regionBasis: "unknown" };
}

async function skeletonTaken(skeleton: string): Promise<boolean> {
  const rows = await authSql<{ user_id: string }[]>`
    select user_id from writer_profiles
    where pen_name_skeleton = ${skeleton} limit 1
  `;
  return rows.length > 0;
}

async function recordAttemptsAndCheck(
  buckets: readonly [
    Parameters<typeof rateLimitAllow>[0],
    Parameters<typeof rateLimitAllow>[0],
  ],
  subjects: readonly [string, string],
): Promise<boolean> {
  const allowed = await Promise.all([
    rateLimitAllow(buckets[0], subjects[0], authSql),
    rateLimitAllow(buckets[1], subjects[1], authSql),
  ]);
  await Promise.all([
    rateLimitRecord(buckets[0], subjects[0], authSql),
    rateLimitRecord(buckets[1], subjects[1], authSql),
  ]);
  return allowed[0] && allowed[1];
}

async function requireUnclaimedSession(
  headers: Headers,
): Promise<{ userId: string; sessionTokenHash: string }> {
  const fresh = await getFreshSession(headers);
  if (!fresh) throw new StitchedError("signed-out");
  const profiles = await authSql<{ status: string }[]>`
    select status from writer_profiles
    where user_id = ${fresh.userId} limit 1
  `;
  if (profiles.length > 0) throw new StitchedError("not-allowed");
  return {
    userId: fresh.userId,
    sessionTokenHash: fresh.sessionTokenHash,
  };
}

export async function claimPenName(
  input: ClaimPenNameInput,
  headers?: Headers,
): Promise<void> {
  const startedAt = Date.now();
  try {
    const resolved = await resolveHeaders(headers);
    const session = await requireUnclaimedSession(resolved);
    assertAttestations(input);
    const ip = getClientIp(resolved);
    const withinLimits = await recordAttemptsAndCheck(
      ["claim-session", "claim-ip"],
      [session.userId, ipSubject(ip)],
    );
    if (!withinLimits) throw new StitchedError("rate-limited");
    if (!(await verifyTurnstile(input.turnstileToken))) {
      throw new StitchedError("rate-limited");
    }
    const penName = normalizePenName(input.penName ?? "");
    if (validatePenName(penName) !== null) {
      throw new StitchedError("invalid-pen-name");
    }
    const skeleton = penNameSkeleton(penName);
    if (await skeletonTaken(skeleton)) {
      throw new StitchedError("invalid-pen-name");
    }
    if (!isValidTimezone(input.timezone)) {
      throw new StitchedError("unknown");
    }
    const readLanguages = normalizeReadLanguages(input.readLanguages ?? []);
    if (!readLanguages.every((lang) => LANGUAGE_SET.has(lang))) {
      throw new StitchedError("unknown");
    }
    // Claim-screen letters (G1 amended 2026-12-12): coerce the
    // wire value to literal booleans, map the pair to the single
    // cadence, and resolve the grant HMAC while the fresh session
    // is live (the my_email definer needs only the session, so
    // this runs before the profile exists). No tick, no HMAC, no
    // consent write below.
    const letters: SignupLetters = {
      weekly: input.letters?.weekly === true,
      daily: input.letters?.daily === true,
    };
    const cadence = signupCadence(letters);
    let signupHmac: string | null = null;
    if (cadence !== "off") {
      signupHmac = await resolveGrantHmacForWriter(authSql, session);
    }
    try {
      await authSql.begin(async (tx) => {
        await setWriterGuc(tx, session.sessionTokenHash);
        await tx`
          select restricted.create_writer_profile(
            ${penName}, ${skeleton}, ${input.timezone},
            ${readLanguages}, ${TERMS_VERSION})
        `;
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new StitchedError("invalid-pen-name");
      }
      throw error;
    }
    // The pen name is claimed. Record the letters boxes through
    // the consent ledger (the single writer for both stores) as
    // source "signup", stamped with which boxes arrived plus
    // the W13 region verdict (`defaultChecked` + `regionBasis`,
    // re-derived from this request's country header above), so
    // consent that arrived through a pre-checked box can be
    // treated differently later.
    // The grant is windowless by design (no window pickers at
    // claim); the writer chooses morning or evening on /me.
    // Letters never block a claim: an unresolvable HMAC or a
    // failed ledger write skips the grant, and the writer can
    // tick on their page instead.
    if (cadence !== "off" && signupHmac !== null) {
      try {
        await setPreferences(
          { sql: authSql },
          session.userId,
          { ...DEFAULT_EMAIL_PREFERENCES, lineCadence: cadence },
          {
            source: "signup",
            locale: localeFromAcceptLanguage(
              resolved.get("accept-language"),
            ),
            emailHmac: signupHmac,
            metadata: signupConsentMetadata(
              letters,
              signupLedgerRegion(input, resolved),
            ),
          },
        );
      } catch {
        // Best-effort by design: the claim above already landed,
        // and /me remains the place to grant consent explicitly.
      }
    }
  } catch (error) {
    await padToFloor(startedAt);
    throw error;
  }
}

export async function checkPenNameAvailability(
  penName: string,
  turnstileToken: string,
  headers?: Headers,
): Promise<{ available: boolean }> {
  const startedAt = Date.now();
  try {
    const resolved = await resolveHeaders(headers);
    const session = await requireUnclaimedSession(resolved);
    const ip = getClientIp(resolved);
    const withinLimits = await recordAttemptsAndCheck(
      ["availability-session", "availability-ip"],
      [session.userId, ipSubject(ip)],
    );
    if (!withinLimits) throw new StitchedError("rate-limited");
    if (!(await verifyTurnstile(turnstileToken))) {
      throw new StitchedError("rate-limited");
    }
    const normalized = normalizePenName(penName ?? "");
    let available = validatePenName(normalized) === null;
    if (available) {
      available = !(await skeletonTaken(penNameSkeleton(normalized)));
    }
    await padToFloor(startedAt);
    return { available };
  } catch (error) {
    await padToFloor(startedAt);
    throw error;
  }
}
