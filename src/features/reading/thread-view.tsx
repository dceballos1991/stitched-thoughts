"use client";

// ThreadView: "card" in the feed (meta, title when there is one, whole stitches
// to ~90 words, links out), "full" on /t/[id] (back link, whole thread, knot
// it row for the opener, composer). Meta, title, stitch text, links and the
// composer all share the column's left edge (the tabs/intro edge); the seam,
// knots and stitch numbers hang outside that edge to the left.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { canAddStitch, canInvite, canKnot, colophon, firstUnseenStitchIndex, inReaderLanguages, keptToday, visibleStitches, type StitchBlock } from "@/domain/rules";
import type { HandMark, Me, Stitch, Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { ThreadDiagram } from "@/ui/thread-diagram";
import {
  Button,
  IntentLink,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  Text,
  Toggle,
  cx,
  useSoundOptional,
  useToast,
} from "@/ui";
import { StitchComposer } from "@/features/compose";
import { STITCH_BLOCK_COPY } from "@/features/compose/controls";
import { HandMarkView } from "@/features/hand";
import { PenNameLink } from "@/features/people";
import { ShareButton } from "@/features/share";
import { InviteControl } from "./invite-control";
import { KnotMark } from "./knot-mark";
import { forkRailFromThread } from "./fork-rail";
import { WallSheet } from "./wall-sheet";
import { DeferredMount } from "./deferred-mount";
import { ThreadBody } from "./thread-body";
import { FORM_LABELS, ago, cardStitches, errorToastCopy, handCount, handsLabel, languageLabel, openingWords, strandsLabel, threadLabel, threadLangAttrs } from "./format";
import { ForkChooser } from "./strands/fork-chooser";
import {
  diagramModel,
  forkAfterIndex as forkIndexOf,
  forkTabs,
  resolveStrand,
  strandViews,
} from "./strands/model";

export function MetaLine({
  thread,
  now,
  me,
  readLanguages,
  linkTime = false,
  showStrandCount = false,
  showDailyLineOrigin = true,
  trailing = null,
}: {
  thread: Thread;
  now: string;
  me: Me | null;
  /** The reader's languages (primary subtags; [] = all). */
  readLanguages: string[];
  linkTime?: boolean;
  /** Quiet action riding at the end of the meta block (share on the
   * full thread page): it closes the tags row, or the primary row
   * when there are no tags, so the meta itself always sets at the
   * full column width and never wraps around it. */
  trailing?: ReactNode;
  /** The full thread page names the split count ("3 strands."); cards
   * stay as they were until ST3 renders it there (plan §6). */
  showStrandCount?: boolean;
  /** Fold "began with today's line." into the line itself (F9) instead
   * of a separate paragraph. The full thread page turns this off and
   * names the head beside the head instead (F10), so it is said once. */
  showDailyLineOrigin?: boolean;
}) {
  const visible = visibleStitches(thread, me);
  const last = visible[visible.length - 1] ?? thread.stitches[thread.stitches.length - 1];
  const when = ago(last?.createdAt ?? thread.createdAt, now).long;
  const strandTotal = showStrandCount ? strandViews(thread, me).length : 0;
  /* Tags sit quietly in the line, each linking to its search (round 3,
     decision 2). The language name shows only when the thread sits
     outside the reader's languages — reached by a link, since the feeds
     already filter those out (decision 3). Two groups (explore F-22):
     what the thread is first, its tags always on their own row
     underneath, dotless at the row's start. */
  type MetaPart = { text: string; href?: string; ariaLabel?: string };
  const primary: MetaPart[] = [
    { text: FORM_LABELS[thread.form] },
    ...(thread.seed !== null && thread.seed !== ""
      ? [{ text: `seed · ${thread.seed}` }]
      : []),
    { text: handsLabel({ ...thread, stitches: visible }) },
    ...(strandTotal > 1 ? [{ text: `${strandTotal} strands` }] : []),
    ...(inReaderLanguages(thread, readLanguages) ? [] : [{ text: languageLabel(thread.lang) }]),
    linkTime
      ? { text: when, href: `/t/${thread.id}`, ariaLabel: `open thread from ${when}` }
      : { text: when },
    ...(thread.knottedAt !== null ? [{ text: "knotted" }] : []),
  ];
  const secondary: MetaPart[] = [
    ...thread.tags.map((tag) => ({
      text: `#${tag}`,
      href: `/tag/${encodeURIComponent(tag)}`,
      ariaLabel: `open #${tag}`,
    })),
    ...(showDailyLineOrigin && thread.dailyLineId !== null
      ? [{ text: "began with today's line." }]
      : []),
  ];
  /* Each item never wraps mid-phrase; a row wraps only between items,
     and the separator dot leads its item (F9) so a wrapped row never
     ends dangling on "·". The tags (the secondary group) always sit
     on their own row under the primary parts, at every width, and
     that row never opens with a dot: its first item is dotless. */
  const renderPart = (part: MetaPart, dotClassName: string, key: string) => (
    <span key={key} className="inline-flex items-center whitespace-nowrap">
      <span aria-hidden="true" className={dotClassName}>
        ·
      </span>
      {part.href !== undefined ? (
        <IntentLink
          href={part.href}
          aria-label={part.ariaLabel}
          className="inline-flex items-center whitespace-nowrap underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:text-ink hover:underline active:text-ink pointer-coarse:min-h-11"
        >
          {part.text}
        </IntentLink>
      ) : (
        part.text
      )}
    </span>
  );
  return (
    <div className="flex min-w-0 flex-col gap-y-1.5">
      <p className="flex min-w-0 flex-wrap items-center gap-y-1.5 font-mono text-meta text-ink-faint">
        {primary.map((part, index) =>
          renderPart(part, index === 0 ? "hidden" : "mx-2", `primary-${index}`),
        )}
        {secondary.length === 0 && trailing !== null ? (
          <span className="ml-auto shrink-0 pl-3">{trailing}</span>
        ) : null}
      </p>
      {secondary.length > 0 ? (
        <p className="flex min-w-0 flex-wrap items-center gap-y-1.5 font-mono text-meta text-ink-faint">
          {secondary.map((part, index) =>
            renderPart(part, index === 0 ? "hidden" : "mx-2", `secondary-${index}`),
          )}
          {trailing !== null ? <span className="ml-auto shrink-0 pl-3">{trailing}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The one meta line a daily-line thread carries (daily line round, WP0/WP3):
 * the head is named once, quietly, and never thanked or ranked — and it
 * never enters the colophon, which lists named hands only. Past days'
 * threads keep the line; only the wall is today's.
 */
export function DailyLineMeta({ thread }: { thread: Thread }) {
  if (thread.dailyLineId === null) {
    return null;
  }
  return (
    <p className="mt-1.5 font-mono text-meta text-ink-faint">began with today&apos;s line.</p>
  );
}

/**
 * The given head above stitch one, typeset as a given: the words in
 * serif italic, with no knot, number, colour or byline — the head is
 * never a hand. The words are `dailyLineHead`, resolved from the line
 * table by the thread's line id when the thread is served (integration
 * round), so every day's head stands here, not only today's.
 *
 * `named` (full thread page, F10): the naming trails the words on the
 * same line, faint mono after a middot — "began with today's line." —
 * so a fragment no longer reads as a truncated stitch or subtitle.
 * Cards pass no `named`: their footer meta already carries the naming,
 * and saying it twice on one card would only duplicate it.
 */
export function DailyLineHead({
  headText,
  named = false,
  ribbonReserve = false,
}: {
  headText: string | null;
  named?: boolean;
  /** Untitled signed-in cards: the keep ribbon hangs over this first
   * text, so a float holds its first lines clear of the ribbon (the
   * same spacer ThreadBody plants in the first stitch — see
   * ribbonReservation). */
  ribbonReserve?: boolean;
}) {
  if (headText === null || headText === "") {
    return null;
  }
  return (
    <div data-daily-line-head="" className="mb-4">
      <p className="font-serif text-piece italic wrap-anywhere text-ink-soft">
        {ribbonReserve ? (
          <span aria-hidden="true" data-ribbon-spacer="" className="float-right ml-2 h-12 w-14" />
        ) : null}
        &quot;{headText}&quot;
        {named ? (
          <span className="ml-2 font-mono text-meta whitespace-nowrap text-ink-faint">
            <span aria-hidden="true">· </span>
            began with today&apos;s line.
          </span>
        ) : null}
      </p>
    </div>
  );
}

const quietLinkBase =
  "inline-flex min-h-11 items-center gap-2 whitespace-nowrap font-mono text-ui underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:text-ink hover:underline active:text-ink";

export const quietLink = `${quietLinkBase} text-ink-soft`;

/** A card's title, linked whole (ui1 card hierarchy: title first). */
export function CardTitle({ threadId, title }: { threadId: string; title: string }) {
  return (
    <h2 className="font-serif text-title text-ink">
      <IntentLink
        href={`/t/${threadId}`}
        className="inline-flex items-center underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:underline active:text-ink pointer-coarse:-my-2 pointer-coarse:py-2"
      >
        {title}
      </IntentLink>
    </h2>
  );
}

/**
 * The card's one footer row (ui1): quiet meta at the left — form, hands,
 * the seed when the thread used it, time, then knotted / an outside
 * language / the daily-line origin when they apply — and at the right
 * the card action ("read 3 strands." when the thread has split, else
 * "read all 4 stitches." when the slice is cut, else "read the whole
 * thread"), "add a stitch" secondary beside it (or the reason in words),
 * and the caller's toggles (keep, share). A split thread names its
 * strand count once, in the read action. Under the
 * row, the tags sit in one faint row that never wraps; overflow fades
 * into the paper instead of breaking the line.
 */
export function CardFooter({
  thread,
  now,
  me,
  readLanguages,
  totalStitches,
  hasMore,
  door,
  reason,
  handCountOverride,
  children,
}: {
  thread: Thread;
  now: string;
  me: Me | null;
  readLanguages: string[];
  totalStitches: number;
  hasMore: boolean;
  door: boolean;
  reason: StitchBlock | null;
  /**
   * Whole-thread hands for a sliced card (ST0 card contract: `handCount`
   * stays whole-thread even though the slice shows one strand). The
   * snapshot card omits it and counts its whole visible thread instead.
   */
  handCountOverride?: number;
  children?: React.ReactNode;
}) {
  const visible = visibleStitches(thread, me);
  const last = visible[visible.length - 1] ?? thread.stitches[thread.stitches.length - 1];
  const when = ago(last?.createdAt ?? thread.createdAt, now).long;
  const strands = strandsLabel(thread);
  /* Whole-thread hands over a sliced card name the slice they do not
     cover (feed F18): a first-strand slice of a split thread, or a part
     shown of an unsplit one, so the count never reads as the slice's. */
  const sliceHands = handCount({ ...thread, stitches: visible });
  const hands =
    handCountOverride !== undefined
      ? `${handCountOverride === 1 ? "1 hand" : `${handCountOverride} hands`}${
          handCountOverride > sliceHands
            ? thread.strands.length > 1
              ? " · first strand shown"
              : " · part shown"
            : ""
        }`
      : handsLabel({ ...thread, stitches: visible });
  const parts: string[] = [
    FORM_LABELS[thread.form],
    hands,
    ...(thread.seed !== null && thread.seed !== "" ? [`seed: ${thread.seed}`] : []),
    when,
    ...(thread.knottedAt !== null ? ["knotted"] : []),
    ...(inReaderLanguages(thread, readLanguages) ? [] : [languageLabel(thread.lang)]),
    ...(thread.dailyLineId !== null ? ["began with today's line."] : []),
  ];
  /* Every visible footer label ends with its period (feed F17), and
     both verbs stand in ink above the faint meta (feed F16): read
     plain, add underlined at rest. The read link's accessible name
     keeps its established forms ("read the whole thread" with no
     stop) so existing name-based navigation is unchanged. */
  const readLabel =
    strands !== null
      ? `read ${strands}`
      : hasMore
        ? `read all ${totalStitches} ${totalStitches === 1 ? "stitch" : "stitches"}.`
        : "read the whole thread.";
  const readAriaLabel =
    strands !== null || hasMore ? readLabel : "read the whole thread";
  /* Card footer (Opus card pass): two levels under the body, never three.
     First what you can do — the read and add links at ui size (a split
     thread's forking rail above signals the split; "read 3 strands."
     names it) — then one faint line that
     carries everything about the thread: form, hands, time, and its tags
     as quiet links in the same rhythm. The toggles (keep, share) pin to
     the actions' right edge even when the row wraps on a phone (feed
     F15); meta separators lead their item, as in MetaLine (F9). */
  return (
    <>
      <div className="flex flex-nowrap items-center justify-between gap-x-5 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
          <IntentLink href={`/t/${thread.id}`} aria-label={readAriaLabel} className={`${quietLinkBase} text-ink`}>
            {readLabel}
          </IntentLink>
          {door ? (
            <IntentLink
              href={{ pathname: `/t/${thread.id}`, hash: "add" }}
              aria-label={`add a stitch to ${threadLabel(thread)}`}
              className={`${quietLinkBase} text-ink underline`}
            >
              add a stitch.
            </IntentLink>
          ) : reason ? (
            <p className="font-mono text-ui text-ink-soft">{STITCH_BLOCK_COPY[reason]}</p>
          ) : null}
        </div>
        {children ? (
          <div className="ml-auto flex shrink-0 items-center gap-x-1">{children}</div>
        ) : null}
      </div>
      <p className="mt-1 flex min-w-0 flex-wrap items-center gap-y-1 font-mono text-meta text-ink-faint">
        {parts.map((part, index) => (
          <span key={`p${index}`} className="inline-flex items-center whitespace-nowrap">
            {index > 0 ? (
              <span aria-hidden="true" className="mx-2">
                ·
              </span>
            ) : null}
            {part}
          </span>
        ))}
      </p>
      {thread.tags.length > 0 ? (
        <p className="mt-1 flex min-w-0 flex-wrap items-center gap-y-1 font-mono text-meta text-ink-faint">
          {thread.tags.map((tag, tagIndex) => (
            <span key={tag} className="inline-flex items-center whitespace-nowrap">
              {tagIndex > 0 ? (
                <span aria-hidden="true" className="mx-2">
                  ·
                </span>
              ) : null}
            <IntentLink
              href={`/search?q=${encodeURIComponent(`#${tag}`)}`}
              aria-label={`search #${tag}`}
              className="inline-flex items-center whitespace-nowrap py-1 underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:text-ink hover:underline active:text-ink pointer-coarse:min-h-11"
            >
              {`#${tag}`}
            </IntentLink>
          </span>
          ))}
        </p>
      ) : null}
    </>
  );
}

function hasTitle(thread: Thread): boolean {
  return thread.title !== null && thread.title !== "";
}

/**
 * Where the hanging ribbon (KeepRibbon below) needs its space held
 * clear of the text on a card. The ribbon is a fixed 44×48px box at
 * `right-3` in both states (only its fill changes — no layout ever
 * shifts); a titled card's title reserves the right edge (`pr-12`)
 * and the ribbon's tail only just reaches the body below it. Untitled
 * cards have no title row — the ribbon would sit on the first text
 * line — so the first text block carries a float spacer instead
 * (`data-ribbon-spacer`, h-12 × w-14 + ml-2: the first ~two lines
 * wrap clear of the ribbon and the measure below is untouched):
 * in the daily-line head when one stands first, else in the first
 * stitch. Signed out there is no ribbon and no reservation.
 */
export function ribbonReservation(thread: Thread, me: Me | null, titled: boolean) {
  const headPresent = thread.dailyLineHead !== null && thread.dailyLineHead !== "";
  const kept = me !== null && me.keeps.includes(thread.id);
  return {
    head: me !== null && !titled && headPresent,
    body: me !== null && !headPresent && (!titled || kept),
  };
}

/**
 * Private bookmark ribbon (wave 2b, keep prototype variant 2): a
 * notched paper ribbon hanging from the top edge at the right, where
 * a bookmark ribbon slips into a book — at the top right of the
 * title line on titled cards/threads, of the first line on untitled
 * ones. Unkept it is a pale outline tab (`fill-paper-raised`,
 * `text-rule-strong`); kept the fill sweeps to ink over ~180 ms with
 * a small transform-only pop from the top edge, so kept threads stay
 * visible as solid tabs while scanning and nothing around the ribbon
 * ever shifts. Hover only deepens the outline ink a step; the box
 * never changes background or opacity. Hidden signed out. By default
 * the parent positions it absolute (cards: the article is relative,
 * the title reserves the right edge by `pr-12`, and the first text
 * lines by a float spacer — see ribbonReservation — when signed in);
 * the full thread header passes a static position instead. The
 * footers no longer carry it. The tooltip (`title`) repeats
 * the aria-label; the toggle sounds the existing keep.on/keep.off
 * recipes (the wrapper's own toggle sound stands down via
 * `sound={false}`, as the shipped footer toggle did).
 */
export function KeepRibbon({
  thread,
  className,
}: {
  thread: Thread;
  /** Positioning override: by default the ribbon hangs absolute at
   * the parent's top right (cards); the full thread header passes a
   * static position so the ribbon stands in its first row. */
  className?: string;
}) {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);
  const kept = me !== null && me.keeps.includes(thread.id);
  /* The keep pop: scaling rides transform only (globals.css), the box
     never changes size, so nothing around the ribbon shifts. Fires
     on the unkept → kept press only, never on first mount and never
     on un-keep (which just sweeps the fill back out). */
  const [popping, setPopping] = useState(false);
  const wasKeptRef = useRef(kept);
  useEffect(() => {
    const was = wasKeptRef.current;
    wasKeptRef.current = kept;
    if (kept && !was) {
      setPopping(true);
      const timer = setTimeout(() => setPopping(false), 420);
      return () => clearTimeout(timer);
    }
  }, [kept]);
  if (me === null) {
    return null;
  }
  const label = kept ? "kept" : `keep ${threadLabel(thread)}`;
  return (
    <Toggle
      sound={false}
      aria-label={label}
      title={label}
      variant="icon"
      pressed={kept}
      className={cx(
        "group absolute top-0 right-3 z-10 h-12 w-11 shrink-0 items-start justify-center px-0 hover:bg-transparent active:bg-transparent",
        className,
      )}
      onPressedChange={async (next) => {
        try {
          await client.toggleKeep(thread.id);
          sound?.play(next ? "keep.on" : "keep.off");
        } catch (error) {
          toast(errorToastCopy(error));
        }
      }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 12 40"
        className={cx(
          "keep-ribbon-glyph shrink-0",
          popping && "keep-ribbon-pop",
          kept
            ? "h-12 fill-ink text-ink"
            : "h-12 fill-paper-raised text-rule-strong group-hover:text-ink-soft",
        )}
      >
        <path d="M1 1h10v38L6 32 1 39Z" stroke="currentColor" strokeWidth="1.25" />
      </svg>
    </Toggle>
  );
}

/**
 * The closing colophon of a knotted thread (docs/HAND-MARK.md): a quiet
 * "hands" micro label, then every named hand in order of first appearance
 * with the mark pinned at their last named stitch here. Writers without a
 * mark show only their pen name, in serif italic; anonymous writers
 * contribute nothing (colophon() already excludes them). Marks draw on
 * the first time the colophon scrolls into view, staggered 150 ms each.
 */
/* One shared observer for every colophon (perf#12): a feed of knotted
   cards must not mint an IntersectionObserver per card. */
const colophonWatchers = new Map<Element, () => void>();
let sharedColophonObserver: IntersectionObserver | null = null;

function watchColophon(el: Element, seen: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    seen();
    return () => {};
  }
  if (sharedColophonObserver === null) {
    sharedColophonObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const callback = colophonWatchers.get(entry.target);
            colophonWatchers.delete(entry.target);
            sharedColophonObserver?.unobserve(entry.target);
            callback?.();
          }
        }
      },
      { threshold: 0.25 },
    );
  }
  colophonWatchers.set(el, seen);
  sharedColophonObserver.observe(el);
  return () => {
    colophonWatchers.delete(el);
    sharedColophonObserver?.unobserve(el);
  };
}

type ColophonEntryData = { penName: string; handMark: HandMark | null };

function ColophonEntry({
  entry,
  replay,
  replayDelayMs = 0,
  compact = false,
}: {
  entry: ColophonEntryData;
  replay: boolean;
  replayDelayMs?: number;
  /** Card variant (feed F23): the mark zone shrinks to w-14. */
  compact?: boolean;
}) {
  return (
    <li className="flex flex-col items-start gap-1.5">
      {/* Fixed mark zone, bottom-aligned (feed F23): every name shares
          one baseline whether its hand left a mark or not. */}
      <span className="flex h-10 items-end">
        {entry.handMark !== null ? (
          <HandMarkView
            mark={entry.handMark}
            penName={entry.penName}
            size="colophon"
            replay={replay}
            replayDelayMs={replayDelayMs}
            className={compact ? "w-14" : undefined}
          />
        ) : (
          <span aria-hidden="true" className="block h-10" />
        )}
      </span>
      {entry.handMark !== null ? (
        <PenNameLink penName={entry.penName} className="font-mono text-meta text-ink-soft" />
      ) : (
        <PenNameLink penName={entry.penName} className="font-serif text-meta italic text-ink-soft" />
      )}
    </li>
  );
}

/**
 * The finished colophon, previewed before knotting: the closing knot, the
 * named hands in order with their marks at colophon size (names only, no
 * counts), and the promise that anonymous hands leave no mark.
 */
function ColophonPreview({ thread }: { thread: Thread }) {
  const me = useStitched((state) => state.me);
  const entries = colophon({ ...thread, stitches: visibleStitches(thread, me) });
  return (
    <div
      data-colophon-preview=""
      className="flex flex-col gap-3 rounded-xs border border-rule bg-paper-raised p-4"
    >
      <span className="flex items-center gap-2">
        <KnotMark variant="closing" />
        <Text variant="micro" className="text-ink-faint">
          hands
        </Text>
      </span>
      {entries.length > 0 ? (
        <ul className="flex flex-wrap gap-x-6 gap-y-4">
          {entries.map((entry) => (
            <ColophonEntry key={entry.penName} entry={entry} replay={false} />
          ))}
        </ul>
      ) : null}
      <Text variant="meta" className="text-ink-faint">
        anonymous hands leave no mark.
      </Text>
    </div>
  );
}

export function Colophon({ thread, variant }: { thread: Thread; variant: "card" | "full" }) {
  const me = useStitched((state) => state.me);
  const ref = useRef<HTMLDivElement>(null);
  const seenId = `${thread.id}:${thread.knottedAt ?? ""}`;
  const [seenFor, setSeenFor] = useState<string | null>(null);
  const seen = seenFor === seenId;

  useEffect(() => {
    const el = ref.current;
    if (el === null) {
      queueMicrotask(() => setSeenFor(seenId));
      return;
    }
    return watchColophon(el, () => setSeenFor(seenId));
  }, [seenId]);

  if (thread.knottedAt === null) {
    return null;
  }
  const entries = colophon({ ...thread, stitches: visibleStitches(thread, me) });
  if (entries.length === 0) {
    return null;
  }

  return (
    <div
      ref={ref}
      data-colophon=""
      className={
        variant === "card"
          ? "mt-6 flex flex-col gap-3"
          : "mt-8 flex flex-col gap-3"
      }
    >
      <Text variant="micro" className="text-ink-faint">
        hands
      </Text>
      {variant === "card" ? (
        <Text variant="meta" className="text-ink-faint">
          named hands. anonymous hands leave no mark.
        </Text>
      ) : null}
      <ul className={variant === "card" ? "flex flex-wrap gap-x-6 gap-y-4" : "flex flex-wrap gap-x-10 gap-y-5"}>
        {entries.map((entry, index) => (
          <ColophonEntry
            key={entry.penName}
            entry={entry}
            replay={seen}
            replayDelayMs={index * 150}
            compact={variant === "card"}
          />
        ))}
      </ul>
    </div>
  );
}

function CardThread({ thread }: { thread: Thread }) {
  const client = useClient();
  const { me, now, readLanguages } = useStitched((state) => ({ me: state.me, now: state.now, readLanguages: state.readLanguages }));
  const visible = visibleStitches(thread, me);
  const { stitches, hasMore } = cardStitches(thread, visible);
  /* The card offers "add a stitch" only when this hand can actually
     stitch (domain verdict); otherwise the footer states the reason in
     words before any tap (council-final #15). A knotted thread's footer
     already says knotted, so it needs no second line. */
  const gate = canAddStitch(thread, me);
  /* Signed-out readers still get the door (the thread page asks for a pen
     name); an empty spool is already said once in the header, so cards
     only name reasons that belong to this thread. */
  const door = gate.ok || gate.reason === "signed-out";
  const reason = !gate.ok && (gate.reason === "twice-in-row" || gate.reason === "max-per-hand") ? gate.reason : null;
  const titled = hasTitle(thread);
  const totalStitches = visible.length;
  const ribbonReserve = ribbonReservation(thread, me, titled);

  /* Card hierarchy (ui1): title, then the body excerpt, then the one
     footer row (meta left, actions right), then the faint tags row.
     The keep ribbon (wave 2b) hangs from the article's top edge at
     the title line's right (the first line's, when untitled); the
     title reserves its right edge while signed in, and on untitled
     cards the first text block carries the ribbon's float spacer. */
  return (
    <article className="relative" {...threadLangAttrs(thread)}>
      <KeepRibbon thread={thread} />
      {titled ? (
        <div className={me !== null ? "pr-12" : undefined}>
          <CardTitle threadId={thread.id} title={thread.title as string} />
        </div>
      ) : (
        /* Untitled cards still carry a heading (seo-c, Q10): the
           opening words, visually hidden — mirroring the full
           thread page's sr-only h1 — so heading navigation does
           not skip untitled threads. */
        <h2 className="sr-only">{openingWords(thread)}</h2>
      )}

      <div className={titled ? "mt-3" : undefined}>
        <DailyLineHead headText={thread.dailyLineHead} ribbonReserve={ribbonReserve.head} />
        <ThreadBody
          thread={thread}
          stitches={stitches}
          me={me}
          client={client}
          now={now}
          forkRail={forkRailFromThread(thread, me)}
          ribbonReserveFirst={ribbonReserve.body}
        />
      </div>

      <Colophon thread={thread} variant="card" />

      <CardFooter
        thread={thread}
        now={now}
        me={me}
        readLanguages={readLanguages}
        totalStitches={totalStitches}
        hasMore={hasMore}
        door={door}
        reason={reason}
      >
        {thread.knottedAt !== null ? <ShareButton thread={thread} me={me} withLabel /> : null}
      </CardFooter>
    </article>
  );
}

/* Visit identities for the strand map's once-per-visit growth
   (FullThread): each mount and each re-entry takes the next. */
let visitCounter = 0;

/** Delay before the knot sheet closes, so sheet.close waits out thread.knot's 350 ms foreground window and is heard (sound#5). */
export const KNOT_CLOSE_DELAY_MS = 350;

function KnotButton({
  thread,
  open,
  onOpenChange,
  onKnotted,
  endStitchId = null,
}: {
  thread: Thread;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** called once the confirm sheet has closed, so the slip can be offered */
  onKnotted?: () => void;
  /** The strand being knotted (ST2); null knots the whole thread. */
  endStitchId?: string | null;
}) {
  const knottingStrand = endStitchId !== null;
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogTrigger variant="secondary">knot it</ResponsiveDialogTrigger>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>{knottingStrand ? "knot this strand?" : "knot this thread?"}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          {knottingStrand
            ? "this strand will be complete. the others stay open."
            : "it will be complete. no one can add a stitch to it."}
        </ResponsiveDialogDescription>
        {knottingStrand ? null : <ColophonPreview thread={thread} />}
        <div className="flex items-center justify-end gap-3">
          <ResponsiveDialogClose variant="quiet">not yet</ResponsiveDialogClose>
          <Button
            variant="primary"
            onClick={async () => {
              try {
                if (endStitchId !== null) {
                  await client.knot(thread.id, endStitchId);
                } else {
                  await client.knot(thread.id);
                }
                sound?.play("thread.knot");
                /* Close after the foreground window, so sheet.close is
                   heard instead of dropped (sound#5). The parent keeps
                   this sheet mounted while open, so the close lands.
                   Then the slip is offered, once the confirm is gone. */
                closeTimerRef.current = setTimeout(() => {
                  onOpenChange(false);
                  /* The router cache keeps this page mounted (hidden)
                     after navigating away, so the delayed offer must
                     check the route still shows this thread (code#8). */
                  if (window.location.pathname === `/t/${thread.id}`) {
                    onKnotted?.();
                  }
                }, KNOT_CLOSE_DELAY_MS);
              } catch (error) {
                toast(errorToastCopy(error));
              }
            }}
          >
            knot it
          </Button>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/**
 * The gentle cross-fade when the strand being read changes (ST2,
 * plan §3): the column settles out and the new path settles in over
 * duration-calm. Keyed by strand in the caller through `strandKey`;
 * reduced motion removes the transition (motion-reduce class).
 *
 * Perf-nav P3: the first mount stands lit — page content never fades
 * in on open — and only a later strand switch replays the cross-fade.
 * Decorative motion (the diagram's draw-on) runs while the writing
 * below is already readable.
 */
function StrandFade({ strandKey, children }: { strandKey: string; children: ReactNode }) {
  const [litKey, setLitKey] = useState(strandKey);
  useEffect(() => {
    if (litKey === strandKey) {
      return;
    }
    const id = requestAnimationFrame(() => setLitKey(strandKey));
    return () => cancelAnimationFrame(id);
  }, [strandKey, litKey]);
  return (
    <div
      data-strand-fade=""
      className={cx(
        "transition-opacity duration-calm ease-ink motion-reduce:transition-none",
        litKey === strandKey ? "opacity-100" : "opacity-0",
      )}
    >
      {children}
    </div>
  );
}

/** Does this entry land on the composer? (add hash, new hash, ?next.) */
function landingWantsComposer(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return (
    window.location.hash === "#" + "add" ||
    window.location.hash === "#" + "new" ||
    new URLSearchParams(window.location.search).has("next")
  );
}

function FullThread({ thread }: { thread: Thread }) {
  const client = useClient();
  const sound = useSoundOptional();
  const dailyLine = useStitched((state) => state.dailyLine ?? null);
  const { me, now, readLanguages } = useStitched((state) => ({ me: state.me, now: state.now, readLanguages: state.readLanguages }));
  /* The knot sheet stays mounted while open even after knotting makes
     canKnot false, so its delayed close (and sheet.close) can land. */
  const [knotOpen, setKnotOpen] = useState(false);
  /* The knot dialog tree mounts on first intent (perf-nav F8): a
     reader who never knots never pays for the sheet. */
  const [knotMounted, setKnotMounted] = useState(false);
  const articleRef = useRef<HTMLElement | null>(null);
  /* What was new when I entered this thread, frozen for the visit: the
     entry effect below then marks the thread read, so the rule and the
     feed lines clear from the next look without moving mid-visit. The
     capture is keyed by pathname, not mount: the router cache keeps a
     visited thread mounted (hidden), so a soft navigation back to it is
     a new entry even though nothing remounts and no pageshow fires.
     Captured by adjusting state during render when the entry changes. */
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const activePath = `/t/${thread.id}`;
  const entryKey = `${thread.id}:${pathname ?? ""}`;
  /* The capture freezes the first unseen stitch's identity (ST2): the
     new-since rule and the landing then locate it along whichever
     strand is being read, instead of assuming the whole thread. */
  const [capture, setCapture] = useState<{ key: string; firstIndex: number | null; firstUnseenId: string | null } | null>(null);
  if (capture === null || capture.key !== entryKey) {
    const firstIndex = firstUnseenStitchIndex(thread, me);
    setCapture({
      key: entryKey,
      firstIndex,
      firstUnseenId: firstIndex === null ? null : (visibleStitches(thread, me)[firstIndex]?.id ?? null),
    });
  }
  const captured = capture !== null && capture.key === entryKey ? capture : null;
  /* Collision marking (thread F15): the composer's open collision
     reports its unseen stitches here, so the reading column marks the
     first of them with the new-since rule as the new arrival and the
     panel's copy reads as its quotation. */
  const [collisionNewIds, setCollisionNewIds] = useState<string[] | null>(null);
  const handleCollisionChange = (ids: string[] | null) => {
    setCollisionNewIds((prev) => {
      if (prev === ids) {
        return prev;
      }
      if (prev !== null && ids !== null && prev.length === ids.length && prev.every((id, i) => id === ids[i])) {
        return prev;
      }
      if (prev === null && ids === null) {
        return prev;
      }
      return ids;
    });
  };
  const [landingWash, setLandingWash] = useState(false);
  /* The slip is offered once, right after knotting, in its own sheet. */
  const [shareOpen, setShareOpen] = useState(false);
  const [justKnotted, setJustKnotted] = useState(false);
  const handleShareOpenChange = (next: boolean) => {
    setShareOpen(next);
    if (!next) {
      setJustKnotted(false);
    }
  };
  /* Strands (ST2): the diagram's folded state is local — auto (null)
     follows the URL: open with no strand named, folded to the strip
     once ?s= names the strand being read. Picking an ending or a
     branch in the full map never folds it (the map stays and redraws
     the lit path); the strip stands only for a ?s= arrival and for
     "skip to the writing.", and strip taps unfold. A revisit (below)
     returns the state to auto. */
  const [diagramOpen, setDiagramOpen] = useState<boolean | null>(null);
  /* The map grows once per visit (the diagram's growKey latch): a
     fresh visit — this mount, a pageshow/popstate return, or a
     client-nav re-entry into a router-cached page — gets a new
     visit id, and the diagram remounts under it below. A session-wide
     latch instead made every return visit show the map at 100%. */
  const [visitId, setVisitId] = useState(() => ++visitCounter);
  const visitKey = `${thread.id}:${visitId}`;
  /* The stitch a deliberate split was started from, held for the
     composer (ST3 owns publish targeting; see the seam note at the
     composer below). Cleared on revisit and by its cancel. */
  const [strandTarget, setStrandTarget] = useState<string | null>(null);
  /* The composer mounts after first paint (perf-nav F8), unless this
     entry lands on it: add-hash, new-hash and ?next arrivals (F11) ask
     for it at once, hash changes while here ask again, and starting
     a strand asks below. The check reads window.location, never the
     prerender (guarded), so a plain read mounts only when scrolled
     near or the browser idles. */
  const [composerWanted, setComposerWanted] = useState<boolean>(landingWantsComposer);
  useEffect(() => {
    const ask = () => {
      if (landingWantsComposer()) {
        setComposerWanted(true);
      }
    };
    window.addEventListener("hashchange", ask);
    window.addEventListener("popstate", ask);
    return () => {
      window.removeEventListener("hashchange", ask);
      window.removeEventListener("popstate", ask);
    };
  }, []);

  /* Opening a thread lifts a fresh sheet (docs/SOUND.md). Keyed on the
     pathname rather than mount: the router cache keeps a visited thread
     mounted, so revisiting it must still sound. Publishing a new thread
     already plays thread.open, and the engine coalesces the navigation
     that follows it. Reading window.location (not usePathname) keeps
     this header-adjacent tree out of prerender blocking. */
  const openedRef = useRef<string | null>(null);
  /* Forgotten on hide/unmount (the router cache hides visited pages
     rather than unmounting them), so showing the thread again sounds.
     Back/forward revisits fire pageshow/popstate without an unmount, so
     those reset too and a state tick re-runs the play below (sound#12). */
  const [showTick, setShowTick] = useState(0);
  useEffect(() => {
    openedRef.current = null;
    return () => {
      openedRef.current = null;
    };
  }, [thread.id]);
  useEffect(() => {
    const revisit = () => {
      openedRef.current = null;
      setCapture(null);
      setLandingWash(false);
      setDiagramOpen(null);
      setStrandTarget(null);
      setVisitId(++visitCounter);
      setShowTick((tick) => tick + 1);
    };
    window.addEventListener("pageshow", revisit);
    window.addEventListener("popstate", revisit);
    return () => {
      window.removeEventListener("pageshow", revisit);
      window.removeEventListener("popstate", revisit);
    };
  }, []);
  /* A client-nav re-entry into this router-cached page is a fresh
     visit too (no pageshow/popstate fires for a link tap back to a
     cached thread): arriving on this thread's path from anywhere
     else takes a new visit id, so the map grows again. */
  const prevPathRef = useRef(pathname);
  useEffect(() => {
    const prev = prevPathRef.current;
    prevPathRef.current = pathname;
    if (prev !== activePath && pathname === activePath) {
      setVisitId(++visitCounter);
    }
  }, [pathname, activePath]);
  /* The play is deferred one tick out of the navigation commit
     (perf-nav F9): with sound on, the first play builds the audio
     graph synchronously, and that work must never hold the thread's
     first paint. A tick of audio lag is inaudible under the open. */
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) {
        clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
    };
  }, []);
  useEffect(() => {
    const path = window.location.pathname;
    if (openedRef.current === path) {
      return;
    }
    openedRef.current = path;
    if (sound === null || sound === undefined) {
      return;
    }
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      sound.play("thread.open");
    }, 0);
  });
  const visible = visibleStitches(thread, me);
  /* Strands (ST2): the reading column is one strand path. The URL
     names it (?s=<endStitchId>); without a valid name the default
     strand (most recent stitch's) is read below the open diagram.
     An unsplit thread has one view whose path is the whole visible
     thread, so nothing below changes shape for it. */
  const views = useMemo(() => strandViews(thread, me), [thread, me]);
  const split = views.length > 1;
  const paramEnd = searchParams.get("s");
  const paramValid = paramEnd !== null && views.some((view) => view.ref.endStitchId === paramEnd) ? paramEnd : null;
  const activeView = resolveStrand(thread, me, views, paramValid);
  const activePathStitches = activeView?.path ?? visible;
  const activeEndId = activeView?.ref.endStitchId ?? null;
  const stitches = activePathStitches.map((stitch, index) => ({ stitch, index }));
  /* The new-since rule and the landing locate the captured first
     unseen stitch along this strand (ST2); on another strand it
     simply is not here (rules §7). */
  const newSinceIndex = (() => {
    const found: number[] = [];
    const id = captured?.firstUnseenId ?? null;
    if (id !== null) {
      const index = activePathStitches.findIndex((stitch) => stitch.id === id);
      if (index >= 0) {
        found.push(index);
      }
    }
    /* A collision landing mid-visit is new on the same terms: the
       column's first collision stitch takes the rule (F15). */
    if (collisionNewIds !== null && collisionNewIds.length > 0) {
      const index = activePathStitches.findIndex((stitch) => collisionNewIds.includes(stitch.id));
      if (index >= 0) {
        found.push(index);
      }
    }
    return found.length > 0 ? Math.min(...found) : null;
  })();
  const diagram = useMemo(() => diagramModel(thread, me, views), [thread, me, views]);
  const diagramIsOpen = diagramOpen ?? paramValid === null;
  const replaceStrandParam = (endId: string) => {
    const hash = typeof window === "undefined" ? "" : window.location.hash;
    router.replace(`${activePath}?s=${encodeURIComponent(endId)}${hash}`, { scroll: false });
  };
  /* Picking an ending (or a branch) in the full diagram: the map
     stays at full size and simply switches the lit path — ST1
     redraws the picked path in place. Frozen open before the URL
     lands so the ?s= arrival cannot fold it (the auto rule reads
     the frozen state). The strip is never reached by picking. */
  const pickFromDiagram = (endId: string) => {
    setDiagramOpen(true);
    replaceStrandParam(endId);
  };
  /* Picking in the column's fork chooser keeps the diagram as it
     stands: freeze the effective state so the auto rule, seeing the
     new ?s=, does not fold an open diagram over the reader. */
  const pickFromChooser = (endId: string) => {
    setDiagramOpen(diagramIsOpen);
    replaceStrandParam(endId);
  };
  /* "skip to the writing.": fold without choosing — no ?s= is
     written, and the default strand (selected on arrival, see
     below) keeps reading below, lit on the folded strip. */
  const skipToWriting = () => {
    setDiagramOpen(false);
    requestAnimationFrame(() => {
      document.getElementById("thread-writing")?.scrollIntoView?.({ block: "start" });
    });
  };
  const composerFocusPendingRef = useRef(false);
  const handleStartStrand = (stitch: Stitch) => {
    setStrandTarget(stitch.id);
    setComposerWanted(true);
    composerFocusPendingRef.current = true;
  };
  /* The strand-start focus (F11): lands once the lazily mounted
     composer stands, retrying per frame until its textarea exists. */
  useEffect(() => {
    if (!composerFocusPendingRef.current) {
      return;
    }
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const root = document.getElementById("add");
      const area = root?.querySelector<HTMLTextAreaElement>("textarea");
      if (area !== null && area !== undefined) {
        composerFocusPendingRef.current = false;
        root?.scrollIntoView?.({ block: "center" });
        area.focus({ preventScroll: true });
        return;
      }
      if (tries < 20) {
        tries += 1;
        frame = requestAnimationFrame(attempt);
      }
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [composerWanted, strandTarget]);
  const forkIndex = split ? forkIndexOf(views) : null;
  const forkSlot = split ? (
    <ForkChooser tabs={forkTabs(views)} activeEndId={activeEndId ?? ""} onPick={pickFromChooser} />
  ) : null;
  /* The composer writes into the strand being read: it receives
     that strand's path as its thread, so its gate and read-back
     already read along the path — twice-in-row follows the path,
     caps are the strand's. A strand knotted at its cap reads
     knotted here while siblings stay open; choosing another strand
     in the chooser or diagram re-aims it. The held split target
     (`strandTarget`, armed by "start a strand from here.") rides
     along as the composer's publish aim: `afterStitchId` at that
     stitch with `startStrand`, cleared once the split publishes. */
  const composerThread: Thread =
    split && activeView !== undefined
      ? {
          ...thread,
          stitches: activeView.path,
          knottedAt:
            activeView.ref.knotted && thread.knottedAt === null
              ? (activeView.path[activeView.path.length - 1]?.createdAt ?? thread.knottedAt)
              : thread.knottedAt,
        }
      : thread;
  /* Closed threads never show a composer (ruling R5): a knotted
     thread, signed in or out, and a knotted strand being read. The
     strand case already says "this strand is knotted." under its
     column; the whole-thread case says so in mono where the composer
     would have stood. Write-first stays only where writing is
     possible (signed-out on an open thread). */
  const threadClosed = thread.knottedAt !== null;
  const strandClosed = split && activeView?.ref.knotted === true;
  const composerClosed = threadClosed || strandClosed;
  const titled = hasTitle(thread);
  /* The wall door (WP3; Opus taste round): once I have published
     today, the door stands only on a thread opened from today's line,
     offering today's wall. Ordinary threads and past days' line
     threads carry no door — yesterday's wall does not exist, and
     today's wall belongs to today's continuations (the today block
     offers it separately after a publish). Offered here on the
     thread, never imposed over the thread or its share slip. A
     client without getDailyWall hides it inside WallSheet. */
  const wallLineId =
    dailyLine !== null && keptToday(me, now) && thread.dailyLineId === dailyLine.id ? dailyLine.id : null;

  /* Share stands quietly at the end of the meta row (below); the
     invite/wall actions stand under the thread for every pointer, so
     the composer follows the writing directly. */
  const endActions = (
    <>
      <InviteControl thread={thread} />
      {wallLineId !== null ? <WallSheet lineId={wallLineId} headText={dailyLine?.text ?? null} /> : null}
    </>
  );
  const hasEndActions = canInvite(thread, me) || wallLineId !== null;

  /* Entering the thread: remember that I have seen it up to now (the
     frozen capture above still rules this visit), and land a "#new"
     arrival — scrolled to the first new stitch, washed once, focus in
     the composer when there is one to write in, else on that stitch's
     knot. Entry-keyed on purpose: state ticks during the visit must
     neither re-mark nor steal focus. A failed read mark only means the
     lines stay for the next look; the landing itself still works. */
  useEffect(() => {
    /* Only the active entry marks and lands: the router cache keeps this
       page mounted while hidden on other routes. A hash change while I
       am here (a bell row for this very thread) is a fresh entry too. */
    if (pathname !== activePath) {
      return;
    }
    const onHashChange = () => {
      setCapture(null);
      setLandingWash(false);
      setShowTick((tick) => tick + 1);
    };
    window.addEventListener("hashchange", onHashChange);
    if (me !== null) {
      void client.markThreadRead?.(thread.id).catch(() => undefined);
    }
    if (window.location.hash !== "#new") {
      return () => window.removeEventListener("hashchange", onHashChange);
    }
    let cancelled = false;
    const washFrame = requestAnimationFrame(() => {
      if (!cancelled) {
        setLandingWash(true);
      }
    });
    const washTimer = setTimeout(() => setLandingWash(false), 2600);
    let retry: ReturnType<typeof setTimeout> | null = null;
    const land = (attempt = 0) => {
      if (cancelled) {
        return;
      }
      const root = articleRef.current;
      const target = newSinceIndex ?? activePathStitches.length - 1;
      const stitchEl =
        root === null || target < 0
          ? null
          : root.querySelector<HTMLElement>(`[data-stitch-index="${target}"]`);
      if (root === null || stitchEl === null) {
        if (attempt < 20) {
          retry = setTimeout(() => land(attempt + 1), 50);
        }
        return;
      }
      stitchEl.scrollIntoView?.({ block: "center" });
      const composer = [...root.querySelectorAll<HTMLTextAreaElement>("textarea")].find(
        (area) => (area.getAttribute("aria-label") ?? "").toLowerCase() === "add a stitch",
      );
      if (composer !== undefined) {
        composer.focus({ preventScroll: true });
      } else {
        root.querySelector<HTMLElement>(`[data-knot="${target}"]`)?.focus({ preventScroll: true });
      }
    };
    land();
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", onHashChange);
      cancelAnimationFrame(washFrame);
      clearTimeout(washTimer);
      if (retry !== null) {
        clearTimeout(retry);
      }
    };
    // Entry-keyed: thread.id + pathname + the revisit tick are the entries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id, pathname, showTick]);

  /* The meta block (primary row, then tags on their own row) with
     share quiet at its end. The daily-line naming stands beside the
     head below (F10), not in this line, so it is said once (F9). */
  const metaRow = (
    <MetaLine
      thread={thread}
      now={now}
      me={me}
      readLanguages={readLanguages}
      showStrandCount
      showDailyLineOrigin={false}
      trailing={
        <ShareButton thread={thread} me={me} withLabel triggerClassName="min-h-11 px-2 text-meta" />
      }
    />
  );

  return (
    <article ref={articleRef} {...threadLangAttrs(thread)}>
      <IntentLink href="/" className={quietLink}>
        <ArrowLeft className="size-4" strokeWidth={1.25} aria-hidden="true" />
        back to all threads
      </IntentLink>

      {/* The title and the keep ribbon share one row: the title wraps
          under itself, the ribbon top-aligns to its first line.
          Untitled threads carry their meta in this row instead. */}
      <div className="mt-8 flex items-start gap-3">
        {titled ? (
          <h1 className="min-w-0 flex-1 font-serif text-title text-ink">{thread.title}</h1>
        ) : (
          <div className="min-w-0 flex-1">
            <h1 className="sr-only">{openingWords(thread)}</h1>
            {metaRow}
          </div>
        )}
        <KeepRibbon thread={thread} className="relative shrink-0" />
      </div>

      {titled ? <div className="mt-2">{metaRow}</div> : null}

      {/* Strands (ST2): only a split thread draws the shape of its
          splitting — the full diagram under the title (picking never
          folds it), or the folded strip pinned under the header on a
          ?s= arrival or after "skip to the writing.". Unsplit
          threads look as before. */}
      {split ? (
        diagramIsOpen ? (
          <div className="mt-6" data-strand-diagram="">
            {/* Arrives with the default strand selected (new ruling,
                superseding R4's unpicked arrival): the strand whose
                writing shows below is lit on the map and pressed in
                the endings list, so map and list always agree. A
                ?s= arrival selects that strand instead (folded to
                the strip below, which carries the same pick). */}
            <ThreadDiagram
              key={visitKey}
              strands={diagram.strands}
              hands={diagram.hands}
              activeEndId={activeEndId}
              onPick={pickFromDiagram}
              variant="full"
              onSkip={skipToWriting}
              growKey={visitKey}
            />
          </div>
        ) : (
          <div data-strand-strip="" className="sticky top-14 z-30 mt-2 border-b border-rule bg-texture-paper py-1">
            <ThreadDiagram
              strands={diagram.strands}
              hands={diagram.hands}
              activeEndId={activeEndId}
              onPick={pickFromDiagram}
              variant="strip"
              onUnfold={() => setDiagramOpen(true)}
            />
          </div>
        )
      ) : null}

      <div id="thread-writing" className="mt-4 scroll-mt-36">
        <DailyLineHead headText={thread.dailyLineHead} named={thread.dailyLineId !== null} />
        <StrandFade strandKey={activeEndId ?? thread.id}>
          {forkIndex !== null && forkIndex < 0 ? <div className="mb-2">{forkSlot}</div> : null}
          <ThreadBody
            thread={thread}
            stitches={stitches}
            me={me}
            client={client}
            now={now}
            newSinceIndex={newSinceIndex}
            landingWash={landingWash}
            totalStitches={split ? activePathStitches.length : undefined}
            seamKnotted={activeView?.ref.knotted}
            forkSlot={forkSlot}
            forkAfterIndex={forkIndex !== null && forkIndex >= 0 ? forkIndex : null}
            onStartStrand={handleStartStrand}
          />
        </StrandFade>
      </div>

      {split && activeView?.ref.knotted && thread.knottedAt === null ? (
        <p className="mt-2 font-mono text-meta text-ink-faint">this strand is knotted.</p>
      ) : null}

      <Colophon thread={thread} variant="full" />

      {/* The invite/wall actions stand under the thread (share rides
          the meta row above), for every pointer. */}
      {hasEndActions ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">{endActions}</div>
      ) : null}
      {shareOpen || justKnotted ? (
        <ShareButton
          thread={thread}
          me={me}
          open={shareOpen}
          onOpenChange={handleShareOpenChange}
          hideTrigger
          justKnotted={justKnotted}
        />
      ) : null}

      {canKnot(thread, me, split ? (activeEndId ?? undefined) : undefined) || knotOpen ? (
        <div className="mt-8 flex items-center gap-x-6 border-t border-rule pt-5">
          <p className="min-w-0 flex-1 font-mono text-ui text-ink-soft">
            {split
              ? "you opened this thread. knot this strand when it feels complete."
              : "you opened this thread. knot it when it feels complete."}
          </p>
          <div className="shrink-0">
            {knotMounted ? (
              <KnotButton
                thread={thread}
                open={knotOpen}
                onOpenChange={setKnotOpen}
                onKnotted={() => {
                  /* The slip is offered when the thread completes; knotting
                     one strand of several leaves the others open. */
                  if (!split) {
                    setJustKnotted(true);
                    setShareOpen(true);
                  }
                }}
                endStitchId={split ? activeEndId : null}
              />
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setKnotMounted(true);
                  setKnotOpen(true);
                }}
              >
                knot it
              </Button>
            )}
          </div>
        </div>
      ) : null}

      <div id="add" className="mt-8 scroll-mt-24">
        {composerClosed ? (
          threadClosed ? (
            <p className="font-mono text-ui text-ink-soft">{STITCH_BLOCK_COPY.knotted}</p>
          ) : null
        ) : (
          <>
            {strandTarget !== null ? (
              <p className="mb-3 flex flex-wrap items-center gap-x-3 font-mono text-ui text-ink-soft">
                starting a strand from this stitch.
                <Button variant="quiet" size="sm" className="px-0" onClick={() => setStrandTarget(null)}>
                  cancel
                </Button>
              </p>
            ) : null}
            <DeferredMount
              when={composerWanted}
              placeholder={<div data-composer-shell="" aria-hidden="true" className="min-h-40" />}
            >
              <StitchComposer
                thread={composerThread}
                strandTargetId={strandTarget}
                onStrandPublished={() => setStrandTarget(null)}
                onCollisionChange={handleCollisionChange}
              />
            </DeferredMount>
          </>
        )}
      </div>
    </article>
  );
}

export function ThreadView(props: { thread: Thread; variant: "card" | "full" }): React.ReactNode {
  return props.variant === "card" ? (
    <CardThread thread={props.thread} />
  ) : (
    <FullThread thread={props.thread} />
  );
}
