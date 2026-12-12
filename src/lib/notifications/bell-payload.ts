// Bell payload derivation ports (plan 08, E38) and the stored-row ->
// BellRow mapping. The ports mirror src/features/reading/format.ts
// (quoteLead, opening words, thread label) and domain threadColors
// exactly, without importing from src/features/** (server code never
// does; unit tests parity-check the outputs). Plan 05 stamps rows at
// fan-out using these same ports as the single source; poll passes the
// stored columns through and re-validates the quoted stitch only.
import { countWords, THREAD_COLORS } from "@/domain/rules";
import { truncateToMinute } from "@/lib/time";

export type BellKind = "stitched" | "knotted" | "invited" | "moderation";

/** One bell row on the wire (plan 08): stored snapshot fields only —
 *  never an actor id, hand id, or writer id (D-06). */
export type BellRow = {
  id: string;
  kind: BellKind;
  threadId: string;
  actorPenName: string | null;
  stitchId: string | null;
  stitchLead: string | null;
  threadLabel: string;
  colorSeq: number | null;
  /** AI-hide category (plan 20): non-null only on system-arm rows. */
  moderationCategory?: string | null;
  createdAt: string;
  read: boolean;
};

/** Category sentences for AI-hide bell rows (plan 20 writer copy). */
export const MODERATION_CATEGORY_SENTENCES: Record<string, string> = {
  "legal-dox":
    "hidden because it reads as a real person's private details.",
  "legal-threat":
    "hidden because it reads as a threat aimed at a real person.",
  "legal-minor":
    "hidden because it reads as sexual content involving a minor.",
  "legal-harassment":
    "hidden because it reads as targeted harassment of a real person.",
  "spam-repeat": "hidden as advertising or repeated posting.",
  graphic:
    "hidden because the explicit detail was the point of it, not the writing.",
  "not-writing": "hidden because it did not read as writing with the thread.",
  "second-read-kept": "a second read kept your words. publish them when ready.",
};

export const MODERATION_SECOND_READ_ROUTE =
  "a steward reads every hidden stitch again on request — report the stitch to ask.";

/** The writer-facing sentence for one AI bell category, or null. */
export function moderationCategorySentence(
  category: string | null,
): string | null {
  if (category === null) return null;
  const sentence = MODERATION_CATEGORY_SENTENCES[category];
  if (sentence === undefined) return null;
  return category === "second-read-kept"
    ? sentence
    : `${sentence} ${MODERATION_SECOND_READ_ROUTE}`;
}

/** A notifications row as stored (fan-out stamps actor/lead/label/colour). */
export type StoredNotificationRow = {
  id: string;
  kind: string;
  actor_pen_name: string | null;
  stitch_id: string | null;
  thread_id: string;
  stitch_lead: string | null;
  thread_label: string | null;
  color_seq: number | null;
  moderation_category?: string | null;
  read_at: Date | string | null;
  created_at: Date | string;
};

function hasLetterOrDigit(token: string): boolean {
  return /[\p{L}\p{N}]/u.test(token);
}

/**
 * Cut text after `maxWords` counted words (same counting as the domain),
 * preserving the original whitespace and line breaks up to the cut.
 * Port of features/reading/format.ts truncateWords.
 */
export function truncateWords(
  text: string,
  maxWords: number,
): { text: string; hasMore: boolean } {
  if (maxWords <= 0) {
    return { text: "", hasMore: countWords(text) > 0 };
  }
  let counted = 0;
  for (const match of text.matchAll(/\S+/gu)) {
    if (!hasLetterOrDigit(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === maxWords) {
      const end = (match.index ?? 0) + match[0].length;
      const cut = text.slice(0, end);
      return { text: cut, hasMore: countWords(text) > maxWords };
    }
  }
  return { text, hasMore: false };
}

/**
 * The first few words of a stitch, as a quotation: original casing kept,
 * whitespace folded to single spaces. `hasMore` marks a cut, so callers
 * can end the quote with an ellipsis. Port of format.ts quoteLead.
 */
export function quoteLead(
  text: string,
  maxWords = 6,
): { text: string; hasMore: boolean } {
  const { text: cut, hasMore } = truncateWords(text.trim(), maxWords);
  const folded = cut.replace(/\s+/gu, " ").trim();
  // Callers end a cut quote with an ellipsis; a sentence stop the cut
  // landed on would read as four dots (flows#2), so the cut drops it.
  return { text: hasMore ? folded.replace(/[.!?,;:]+\s*$/u, "") : folded, hasMore };
}

/** The opening words that stand in when a thread has no title. */
export function openingWords(openingText: string | null | undefined): string {
  if (openingText === null || openingText === undefined || openingText === "") {
    return "";
  }
  const { text, hasMore } = truncateWords(openingText.trim(), 6);
  return hasMore ? `${text}...` : text;
}

/** A thread's display name: its title, or the opening words when it has none. */
export function threadLabel(
  title: string | null | undefined,
  openingText: string | null | undefined,
): string {
  return title !== null && title !== undefined && title !== ""
    ? title
    : openingWords(openingText);
}

/**
 * Hand -> colour rank 1..6 in order of first appearance in the visible
 * sequence, cycling after 6 (domain threadColors semantics over hand
 * ids in stitch order). Null when the hand never appears.
 */
export function handColorMap(
  handIdsInOrder: readonly string[],
): Map<string, number> {
  const colors = new Map<string, number>();
  for (const hand of handIdsInOrder) {
    if (!colors.has(hand)) {
      colors.set(hand, (colors.size % THREAD_COLORS) + 1);
    }
  }
  return colors;
}

/** One hand's first-appearance colour rank (1..6), or null when absent. */
export function colorSeqForHand(
  handIdsInOrder: readonly string[],
  targetHand: string,
): number | null {
  return handColorMap(handIdsInOrder).get(targetHand) ?? null;
}

export type BellRowContext = {
  /** The notice's own stitch is hidden or deleted (stitched rows only). */
  stitchHiddenOrMissing?: boolean;
  /** The notice's own stitch is by a hand the viewer blocked in this thread. */
  stitchBlocked?: boolean;
  /** Derived label used only when the stored thread_label is null. */
  threadLabelFallback?: string | null;
};

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Map one stored notifications row to its BellRow. Pass-through rules
 * (D-06, F12/F16): actor/lead/colour are forced null by kind (moderation
 * never quotes any stitch); a stitched row whose own stitch is now
 * hidden, deleted, or viewer-blocked loses both actor and lead — never
 * a fallback quote from another stitch.
 */
export function toBellRow(
  row: StoredNotificationRow,
  ctx: BellRowContext = {},
): BellRow {
  const kind = row.kind as BellKind;
  const suppressed =
    kind === "stitched" &&
    (ctx.stitchHiddenOrMissing === true || ctx.stitchBlocked === true);

  let actorPenName: string | null = null;
  if (kind === "stitched" || kind === "invited") {
    actorPenName = suppressed ? null : row.actor_pen_name;
  }

  const stitchLead =
    kind === "stitched" && !suppressed ? row.stitch_lead : null;
  const colorSeq = kind === "stitched" && !suppressed ? row.color_seq : null;

  return {
    id: row.id,
    kind,
    threadId: row.thread_id,
    actorPenName,
    stitchId: row.stitch_id,
    stitchLead,
    threadLabel: row.thread_label ?? ctx.threadLabelFallback ?? "",
    colorSeq,
    moderationCategory:
      kind === "moderation" ? (row.moderation_category ?? null) : null,
    createdAt: truncateToMinute(toDate(row.created_at)).toISOString(),
    read: row.read_at !== null,
  };
}
