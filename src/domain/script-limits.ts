// Per-script counting limits (D-15): one pure config shared by the
// composer, the simulator now and the server later. Character-mode
// scripts (Han, Hiragana, Katakana) count graphemes; everything else
// counts words. The mode is chosen by the stitch text's leading script,
// never by the thread's language.

export type CountUnit = "word" | "char";

/**
 * The limits each counting mode maps to. The char thread cap is 500 × 3
 * and the char title cap is 6 words × 5 graphemes — config planning
 * values, not derived in code. JA spool/stitch values are starting
 * config a JST steward confirms (founder step), never component
 * literals.
 */
export const LIMITS = {
  word: { spool: 100, stitch: 50, thread: 500 },
  char: { spool: 300, stitch: 120, thread: 1500 },
  title: { word: 6, char: 30 },
} as const;

const FIRST_CHAR_RE = /[\p{L}\p{N}]/u;
const CHAR_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * The counting unit of a text: decided by the first grapheme that is a
 * letter or a digit. Han, Hiragana or Katakana reads "char"; anything
 * else reads "word", as does text with no letter or digit at all.
 * Leading punctuation, emoji and spaces never decide it.
 */
export function unitForText(text: string): CountUnit {
  for (const ch of text) {
    if (!FIRST_CHAR_RE.test(ch)) continue;
    return CHAR_SCRIPT_RE.test(ch) ? "char" : "word";
  }
  return "word";
}

/**
 * True when the text holds a forbidden control: any Unicode Cc code
 * point except newline and tab, or a bidi control (embedding/override
 * and directional marks) that could reorder rendered text. ZWJ and
 * ZWNJ are not forbidden — they sit inside ordinary words and emoji.
 */
export function hasForbiddenControls(text: string): boolean {
  for (const ch of text) {
    if (ch === "\n" || ch === "\t") continue;
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x00 && cp <= 0x1f) || (cp >= 0x7f && cp <= 0x9f)) return true;
    if (
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      cp === 0x061c ||
      cp === 0x200e ||
      cp === 0x200f
    ) {
      return true;
    }
  }
  return false;
}
