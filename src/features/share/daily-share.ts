// The daily-line share artifact (daily line round, WP2): plain text,
// generated on the device, copied only by the writer. It quotes only the
// shared line — never any stitch, including the writer's own — and varies
// by day and thread through form and thread state, not a fixed dot row.
// The copy opens on the day and the line, states that the writer
// continued it, and links to reading first, never the composer.
import { seedPlacement } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { cardHands } from "./render-card";

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
] as const;

/** The artifact's day label ("12 dec"), in local time from an ISO instant; empty when unparsable. */
export function dailyShareDateLabel(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return "";
  }
  return `${at.getDate()} ${MONTHS[at.getMonth()]}`;
}

export type DailyShareInput = {
  /** The shared line's words, resolved from the shard table by the caller — never stored on the thread. */
  headText: string;
  /** Today's seed word, for the quiet clause when the writer placed it in the opening stitch. */
  seedWord?: string;
  /** Host the link names, without scheme ("stitchedthoughts.com" in production). */
  host?: string;
};

/**
 * The copy-ready artifact for a thread opened on today's line:
 *
 *   stitched thoughts · 12 dec · today's line
 *   "the ferry was late again, and"
 *   you continued · fragment · still open
 *   read the whole thread · stitchedthoughts.com/t/<id>
 *
 * Once knotted, "still open" becomes "knotted · N hands" (hands are
 * already public on knotted threads, so nothing new is disclosed). A
 * named opening adds the pen name ("you continued as moth light."); an
 * anonymous one adds nothing. When the opening places the seed (via the
 * domain's fail-open `seedPlacement`, never a verdict on the writing),
 * one clause is appended: "seed mending fell near the close."
 */
export function dailyShareText(thread: Thread, input: DailyShareInput): string {
  const head = input.headText.trim();
  const day = dailyShareDateLabel(thread.createdAt);
  const dayPart = day === "" ? "stitched thoughts · today's line" : `stitched thoughts · ${day} · today's line`;
  const opening = thread.stitches[0];
  const who =
    opening !== undefined && opening.signature === "named" && opening.penName !== null && opening.penName.trim() !== ""
      ? `you continued as ${opening.penName.trim()}`
      : "you continued";
  const state =
    thread.knottedAt !== null
      ? `knotted · ${cardHands(thread)} ${cardHands(thread) === 1 ? "hand" : "hands"}`
      : "still open";
  const seedWord = (input.seedWord ?? thread.seed ?? "").trim();
  const seedClause =
    seedWord !== "" && opening !== undefined && seedPlacement(opening.text, seedWord) === "found"
      ? ` · seed ${seedWord} fell near the close.`
      : "";
  const host = (input.host ?? "stitchedthoughts.com").trim();
  return [
    dayPart,
    `"${head}"`,
    `${who} · ${thread.form} · ${state}${seedClause}`,
    `read the whole thread · ${host}/t/${thread.id}`,
  ].join("\n");
}
