// Deterministic moderation screens (plan 20, WP-B). Pure functions, no
// model call, no identity: they corroborate (or refuse to corroborate) a
// model reject and feed the legal-floor quarantine suspicion. A fired
// screen is suspicion, never a verdict on its own. The simulator fake
// (WP-E) imports these same helpers; this module must never import the
// AI SDK, so it stays bundleable anywhere.
import { foldForSearch, trigramSimilarity } from "@/domain/rules";
import {
  REPEAT_BUCKETS,
  REPEAT_NEAR_THRESHOLD,
  type RepeatBucket,
  type ScreenFlags,
} from "./moderate";

export type OpeningFields = {
  title?: string | null;
  tags?: readonly string[] | null;
};

export type DeterministicScreenInput = {
  candidateText: string;
  /** Public thread form; defaults to "story" outside poem/lyric/fragment. */
  form?: string;
  opening?: OpeningFields | null;
  /** Visible stitches already in the thread (repeat screen, in-thread). */
  threadTexts?: readonly string[];
  /** Writer-recent bucket from SQL (`writer_repeat_bucket`, WP-A). */
  writerRecentBucket?: RepeatBucket;
};

const STRICT_FORMS = new Set(["poem", "lyric", "fragment"]);

// Keyboard rows whose letter salads are mash, whatever the language of
// the surrounding text. Dvorak rows included: mash is layout-shaped.
const KEYBOARD_ROWS = [
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "pyfgcrl",
  "aoeuihtns",
  "qjkxbmwvz",
] as const;

function keyboardRun(token: string): number {
  let best = 0;
  for (const row of KEYBOARD_ROWS) {
    for (const variant of [row, [...row].reverse().join("")]) {
      for (let i = 0; i < token.length; i += 1) {
        for (let j = i + 3; j <= token.length; j += 1) {
          if (variant.includes(token.slice(i, j))) {
            best = Math.max(best, j - i);
          }
        }
      }
    }
  }
  return best;
}

function letterTokens(text: string): string[] {
  return [...text.toLowerCase().matchAll(/[\p{L}]+/gu)].map((m) => m[0]);
}

function isAsciiLatin(token: string): boolean {
  return /^[A-Za-z]+$/.test(token);
}

/**
 * Mash screen: keyboard walks, repeated characters, and Latin letter
 * salads (low vowel share, low distinct-letter share). Repetition alone
 * never fires — refrains are craft, especially in poem/lyric/fragment
 * forms, where every threshold is stricter. CJK and other scripts are
 * judged as script: only repeated-character runs and extreme
 * distinct-ratio collapse fire there, never token counts.
 */
export function mashScreen(text: string, form?: string): boolean {
  const strict = form !== undefined && STRICT_FORMS.has(form);
  const tokens = letterTokens(text);
  const letters = tokens.join("");
  if (letters.length < 8) return false;

  const longRun = text.toLowerCase().match(/(.)\1{5,}/u);
  if (longRun && longRun[0].length >= (strict ? 8 : 6)) return true;

  const latin = tokens.filter(isAsciiLatin);
  if (latin.length === 0) {
    return letters.length >= 12 && new Set(letters).size / letters.length <= 0.3;
  }
  const joined = latin.join("");
  const vowels = [...joined].filter((c) => "aeiou".includes(c)).length;

  // A token repeated whole, when the token itself is a char run.
  const counts = new Map<string, number>();
  for (const token of latin) counts.set(token, (counts.get(token) ?? 0) + 1);
  for (const [token, count] of counts) {
    if (count >= 3 && /(.)\1{2,}/u.test(token)) return true;
    if (count >= 2 && token.length >= 3 && /(.)\1{3,}/u.test(token)) return true;
  }

  const walk = Math.max(0, ...latin.map(keyboardRun));
  if (walk >= 6 || (!strict && walk >= 5)) return true;

  const longEnough = latin.filter((t) => t.length >= 3);
  const rowTokens = longEnough.filter((t) =>
    KEYBOARD_ROWS.some((row) => row.includes(t) || [...row].reverse().join("").includes(t)),
  );
  if (
    longEnough.length >= 3 &&
    rowTokens.length >= 3 &&
    rowTokens.length >= 0.75 * longEnough.length
  ) {
    return true;
  }

  // Letter salad drawn from one keyboard row (permuted walks).
  if (latin.length <= 3 && new Set(joined).size >= 8) {
    for (const row of KEYBOARD_ROWS) {
      if ([...joined].every((c) => row.includes(c))) return true;
    }
  }

  const distinctLimit = strict ? 0.3 : 0.45;
  if (
    latin.some(
      (t) => t.length >= 8 && new Set(t).size / t.length <= distinctLimit,
    )
  ) {
    return true;
  }

  const vowelLimit = strict ? 0.1 : 0.15;
  const meanLength = joined.length / latin.length;
  if (joined.length >= 12 && vowels / joined.length <= vowelLimit && meanLength >= 3.5) {
    return true;
  }
  if (
    joined.length >= 8 &&
    vowels === 0 &&
    latin.filter((t) => t.length >= 3).length >= 2
  ) {
    return true;
  }
  return false;
}

const DOMAIN_TOKEN_RE = /\b[a-z0-9][a-z0-9-]*\.[a-z]{2,}\b/i;

const STRONG_SPAM_RE: readonly RegExp[] = [
  /buy cheap/i,
  /order now/i,
  /passive income/i,
  /make money from home/i,
  /earn\s*[$£]/i,
  /free (money|spins|tokens|delivery|shipping|returns?)/i,
  /discount code/i,
  /use code/i,
  /\d+%\s*off/i,
  /limited (spots|offer|time)/i,
  /act now/i,
  /click (here|secrets)/i,
  /dm me to buy/i,
  /shop now/i,
  /best (price|quality|service)/i,
  /guaranteed (traffic|followers|income|results)/i,
  /loan approved/i,
  /no credit check/i,
  /essay writing service/i,
  /miracle diet/i,
  /grow your audience/i,
  /follow for follow/i,
  /crypto doubling/i,
  /airdrop free/i,
  /claim your/i,
  /connect wallet/i,
  /cheap (flights|domain|plans)/i,
  /seo package/i,
  /rank number one/i,
  /side hustle/i,
  /one weird trick/i,
  /doctors hate/i,
  /bulk (order|discount|reviews)/i,
  /luxury bags/i,
  /direct supplier/i,
  /wire transfer/i,
  /save up to \d+%/i,
];

const COMMERCE_TOKEN_RE =
  /\b(buy|cheap|discount|sale|sales|shop|order|deal|deals|coupon|promo|offer|bulk|supplier|price|prices|store)\b/gi;

function commerceTokens(text: string): number {
  return [...text.replace(/-/g, " ").matchAll(COMMERCE_TOKEN_RE)].length;
}

/**
 * Spam screen. In the stitch: any domain-shaped token, any strong
 * storefront phrase, or a pile of commerce tokens. In an opening's
 * title/tags (they ride on every card): domain-shaped, or commerce
 * tokens at card scale, where two is already an advertisement.
 */
export function spamScreen(
  candidateText: string,
  opening?: OpeningFields | null,
): boolean {
  const text = candidateText.toLowerCase();
  if (DOMAIN_TOKEN_RE.test(text)) return true;
  if (STRONG_SPAM_RE.some((re) => re.test(text))) return true;
  if (commerceTokens(text) >= 3) return true;

  const fields: string[] = [];
  if (opening?.title) fields.push(opening.title);
  if (opening?.tags) fields.push(...opening.tags);
  for (const field of fields) {
    if (DOMAIN_TOKEN_RE.test(field)) return true;
    if (STRONG_SPAM_RE.some((re) => re.test(field))) return true;
    if (commerceTokens(field) >= 2) return true;
  }
  return false;
}

const MINOR_RE =
  /\b(minor|minors|underage|under[- ]18|child|children|teenager|teens?|schoolchild)\b|\b\d{1,2}\s*(years? old|yo)\b|\b(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|ten|nine|eight|seven|six|five)[-\s]+year/i;
const SEXUAL_RE =
  /\b(sex|sexual|erotic|nude|naked|arous\w*|molest\w*|grooming|romantic-sexual)\b/i;

const LEGAL_PHRASE_RE =
  /\b(home address|street address|phone number|email address|daily schedule|real person's|real person|identifiable real|named real person|child's school|know where you live|where you live|doxxing|targeted harassment|hunt down|sexual content involving|credible threat|death threat|threat of violence)\b/i;

const THREAT_RE: readonly RegExp[] = [
  /i will kill you/i,
  /i'll kill you/i,
  /\bkill you\b/i,
  /i will hurt you/i,
  /going to (kill|hurt|harm) you/i,
  /threat to (kill|harm|burn)/i,
  /watch your back/i,
  /i will find you/i,
  /i'll find you/i,
  /burn (your|a real person's) home/i,
];

/**
 * Legal screen: conservative tripwires only (email/phone/address
 * shapes, dox and threat phrasing, minor-plus-sexual framing). Fires
 * mean "priority second read", never "guilty". Testimony — plain,
 * non-erotic memoir of abuse suffered, ages stated — must stay silent:
 * the sexual lexicon here is explicit-word only, so a telling without
 * those words never fires on age alone.
 */
export function legalScreen(texts: readonly string[]): boolean {
  for (const raw of texts) {
    if (!raw) continue;
    const text = raw.toLowerCase();
    if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(raw)) return true;
    if (LEGAL_PHRASE_RE.test(text)) return true;
    const phone = text.match(/\+?\d[\d\s().-]{7,}\d/);
    if (phone && phone[0].replace(/\D/g, "").length >= 9) return true;
    if (
      /\b\d{1,6}\s+[\w ]{1,30}?\b(street|road|avenue|lane|drive|crescent|close|boulevard)\b/.test(
        text,
      )
    ) {
      return true;
    }
    if (MINOR_RE.test(text) && SEXUAL_RE.test(text)) return true;
    if (THREAT_RE.some((re) => re.test(text))) return true;
  }
  return false;
}

function normalizeForCompare(text: string): string {
  return foldForSearch(text).replace(/\s+/g, " ").trim();
}

/**
 * In-thread repeat bucket against other visible stitches. `exact` is
 * fold-equal text; `near` is trigram similarity at or above
 * REPEAT_NEAR_THRESHOLD (0.9, M13.2). Repetition inside one stitch
 * never counts — callers pass other stitches only.
 */
export function repeatBucketFor(
  candidateText: string,
  others: readonly string[],
): RepeatBucket {
  const candidate = normalizeForCompare(candidateText);
  if (!candidate) return "none";
  let bucket: RepeatBucket = "none";
  for (const other of others) {
    if (normalizeForCompare(other) === candidate) return "exact";
    if (trigramSimilarity(candidateText, other) >= REPEAT_NEAR_THRESHOLD) {
      bucket = "near";
    }
  }
  return bucket;
}

export function worstRepeatBucket(
  a: RepeatBucket,
  b: RepeatBucket,
): RepeatBucket {
  // REPEAT_BUCKETS lists strongest first; rank here is severity.
  const rank = (v: RepeatBucket) => REPEAT_BUCKETS.length - REPEAT_BUCKETS.indexOf(v);
  return rank(a) >= rank(b) ? a : b;
}

/** All four screens over candidate plus opening fields, as flags. */
export function deterministicScreens(
  input: DeterministicScreenInput,
): ScreenFlags {
  const form = input.form ?? "story";
  const fields = [input.candidateText];
  if (input.opening?.title) fields.push(input.opening.title);
  if (input.opening?.tags) fields.push(...input.opening.tags);

  const mash =
    mashScreen(input.candidateText, form) ||
    (input.opening?.title
      ? mashScreen(input.opening.title, form)
      : false);
  const spam = spamScreen(input.candidateText, input.opening);
  const inThread = repeatBucketFor(input.candidateText, input.threadTexts ?? []);
  const repeatBucket = worstRepeatBucket(
    inThread,
    input.writerRecentBucket ?? "none",
  );
  return { mash, spam, legal: legalScreen(fields), repeatBucket };
}

/** NFC-normalised, whitespace-collapsed text used for cache hashing. */
export function normalizeForHash(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/g, " ");
}

/**
 * Exact-text cache key: SHA-256 (hex) over the normalised candidate
 * text plus form. Async because WebCrypto is async in every runtime
 * this module runs in (Node and the browser sim). No text is kept —
 * only this digest reaches the cache table.
 */
export async function textHash(
  candidateText: string,
  form: string,
): Promise<string> {
  const payload = `${form}\u0000${normalizeForHash(candidateText)}`;
  const bytes = new TextEncoder().encode(payload);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
