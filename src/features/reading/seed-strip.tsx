"use client";

// Today's seed inside the one "today" block (daily line WP1, ruling T1;
// Opus taste round; UX apply R1): the block opens compact — today's
// line first (its label shares the hide/show baseline; children from
// daily-strip), then the seed word on one quiet line with its
// explanation. Seed rows, the doors rows (passed in by daily-strip)
// and the seed start door sit behind one "more ways in." disclosure,
// closed by default and remembered for the session, so the writing
// starts inside the first phone viewport. At zero words left (signed
// in) the start door is hidden rather than offered. The whole block
// still collapses behind hide/show for the session (sessionStorage).
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { localDate, seedFeed, visibleStitches, wordsLeftToday } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { Button, cx, useSoundOptional } from "@/ui";
import { NewThreadButton } from "@/features/compose";
import { SeedWord } from "@/features/compose/controls";
import { handsLabel, truncateWords } from "./format";

const COLLAPSED_KEY = "st-seed-collapsed";
const SEED_HEARD_KEY = "st-seed-heard";
const CHANGE_EVENT = "st-seed-collapsed-change";
const MORE_WAYS_KEY = "st-more-ways-open";
const MORE_WAYS_CHANGE_EVENT = "st-more-ways-open-change";

/** The collapsed choice lives in sessionStorage (the session), read as an external store so server and first client render agree on expanded. */
function subscribeToCollapsed(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

let collapsedWithoutStorage = false;

function collapsedSnapshot(): boolean {
  try {
    return window.sessionStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return collapsedWithoutStorage;
  }
}

function expandedServerSnapshot(): boolean {
  return false;
}

function writeCollapsed(collapsed: boolean) {
  try {
    window.sessionStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    collapsedWithoutStorage = collapsed;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The "more ways in." choice, remembered for the session like the collapse above (R1). */
function subscribeToMoreWays(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(MORE_WAYS_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(MORE_WAYS_CHANGE_EVENT, onChange);
  };
}

let moreWaysWithoutStorage = false;

function moreWaysSnapshot(): boolean {
  try {
    return window.sessionStorage.getItem(MORE_WAYS_KEY) === "1";
  } catch {
    return moreWaysWithoutStorage;
  }
}

function writeMoreWays(open: boolean) {
  try {
    window.sessionStorage.setItem(MORE_WAYS_KEY, open ? "1" : "0");
  } catch {
    moreWaysWithoutStorage = open;
  }
  window.dispatchEvent(new Event(MORE_WAYS_CHANGE_EVENT));
}

/**
 * One quiet disclosure for the extra ways in (R1): seed rows, doors and
 * the seed start door. Closed by default; the choice is remembered for
 * the session. Renders nothing when there is nothing to disclose.
 */
export function MoreWaysIn({
  children,
  hasContent,
}: {
  children: ReactNode;
  hasContent: boolean;
}): ReactNode {
  const open = useSyncExternalStore(subscribeToMoreWays, moreWaysSnapshot, expandedServerSnapshot);
  if (!hasContent) {
    return null;
  }
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          aria-expanded={open}
          aria-controls="more-ways-in-body"
          onClick={() => writeMoreWays(!open)}
          className="min-h-11 shrink-0 text-ink"
        >
          more ways in.
          <ChevronDown
            className={cx("size-4 transition-transform duration-calm ease-ink", open ? "rotate-180" : undefined)}
            strokeWidth={1.25}
            aria-hidden="true"
          />
        </Button>
      </div>
      {open ? <div id="more-ways-in-body">{children}</div> : null}
    </div>
  );
}

function SeedRow({ thread, me }: { thread: Thread; me: ThreadViewMe }) {
  const visible = visibleStitches(thread, me);
  const opening = thread.stitches[0];
  const preview =
    opening === undefined
      ? { text: "", hasMore: false }
      : truncateWords(opening.text.trim(), 12);
  const text = preview.hasMore ? `${preview.text}...` : preview.text;
  return (
    <Link
      href={`/t/${thread.id}`}
      className="flex min-h-11 items-baseline justify-between gap-4 py-2"
    >
      <span className="min-w-0 font-serif text-ui text-ink sm:text-piece">{text}</span>
      <span className="shrink-0 whitespace-nowrap font-mono text-meta text-ink-faint">
        {handsLabel({ ...thread, stitches: visible })}
      </span>
    </Link>
  );
}

type ThreadViewMe = Parameters<typeof visibleStitches>[1];

export function SeedStrip({
  children,
  heading,
  doors,
  doorThreadIds,
}: {
  /** The line's words and door, under the heading (daily-strip). */
  children?: ReactNode;
  /** The block's first label, sharing its baseline with hide/show. */
  heading?: ReactNode;
  /** The doors rows (daily-strip), shown inside "more ways in." */
  doors?: ReactNode;
  /** Door thread ids: seed rows never repeat a door (R1 dedupe). */
  doorThreadIds?: readonly string[];
}): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const sound = useSoundOptional();
  const collapsed = useSyncExternalStore(
    subscribeToCollapsed,
    collapsedSnapshot,
    expandedServerSnapshot,
  );

  const threads = useMemo(() => seedFeed(state), [state]);
  /* The seed door hides at zero words left (signed in): a door that only
     apologises is a false door (council-final #8). Signed out it still
     offers sign-in, like the feed prompt. */
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;

  /* seed.reveal the first time the strip shows on a local day; the date
     is remembered in localStorage so remounts stay silent that day. The
     flag is written only when the sound actually played (sound#1): on a
     direct load no gesture exists yet, so the engine drops the play and
     the reveal is retried once on the first pointer/key gesture while
     the strip is showing. */
  const seedWord = state.seed;
  useEffect(() => {
    if (seedWord === "" || sound === null) {
      return;
    }
    const today = localDate(new Date().toISOString());
    let heard = false;
    try {
      heard = window.localStorage.getItem(SEED_HEARD_KEY) === today;
    } catch {
      heard = false;
    }
    if (heard) {
      return;
    }
    const markHeard = () => {
      try {
        window.localStorage.setItem(SEED_HEARD_KEY, today);
      } catch {
        /* storage unavailable: the reveal still sounded for this showing */
      }
    };
    if (sound.play("seed.reveal")) {
      markHeard();
      return;
    }
    const replay = () => {
      cleanup();
      if (sound.play("seed.reveal")) {
        markHeard();
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointerdown", replay);
      window.removeEventListener("keydown", replay);
    };
    window.addEventListener("pointerdown", replay);
    window.addEventListener("keydown", replay);
    return cleanup;
  }, [seedWord, sound]);

  if (state.seed === "") {
    /* No seed, no seed part: a seedless today block (line only) is
       rendered by DailyStrip in daily-strip.tsx, never an empty band here. */
    return null;
  }

  const toggle = () => {
    writeCollapsed(!collapsed);
  };

  /* With a line heading, the heading is the first label and hide/show
     sits on its baseline (Opus taste round); collapsed, the summary
     names both parts. Without a heading, the header is the seed label
     and word. The seed word stays quiet under the line (one label for
     the band, the word a step down from the line itself). */
  const hasHeading = heading !== undefined;
  const doorIds = new Set(doorThreadIds ?? []);
  const seedThreads = threads.filter((thread) => !doorIds.has(thread.id));
  /* R1/UXME-35: with doors rendering, seed rows drop to two and never
     repeat a door thread. */
  const shownSeedThreads = doors !== undefined ? seedThreads.slice(0, 2) : seedThreads;
  const hasMoreWays = shownSeedThreads.length > 0 || doors !== undefined || !spoolSpent;
  return (
    <section
      aria-label={hasHeading || children !== undefined ? "today" : "today's seed"}
      className="border-b border-rule pb-6"
    >
      <div
        className={
          hasHeading ? "flex items-baseline justify-between gap-4" : "flex items-start justify-between gap-4"
        }
      >
        {hasHeading ? (
          collapsed ? (
            <p className="font-mono text-micro uppercase text-ink-faint">today&apos;s line. today&apos;s seed.</p>
          ) : (
            heading
          )
        ) : (
          <div className="flex flex-col gap-1">
            <p className="font-mono text-micro uppercase text-ink-faint">today&apos;s seed</p>
            <SeedWord seed={state.seed} className="font-serif text-piece italic text-ink-soft" />
          </div>
        )}
        <Button
          type="button"
          variant="quiet"
          size="sm"
          aria-label={
            collapsed
              ? hasHeading
                ? "show today"
                : "show today's seed"
              : hasHeading
                ? "hide today"
                : "hide today's seed"
          }
          aria-expanded={!collapsed}
          aria-controls="today-seed-body"
          onClick={toggle}
          className="min-h-11 shrink-0 text-ink"
        >
          {collapsed ? "show" : "hide"}
          <ChevronDown
            className={cx("size-4 transition-transform duration-calm ease-ink", collapsed ? undefined : "rotate-180")}
            strokeWidth={1.25}
            aria-hidden="true"
          />
        </Button>
      </div>

      {collapsed ? null : (
        <div id="today-seed-body" className="mt-3 flex flex-col gap-3">
          {children}
          {hasHeading ? (
            <div className="flex flex-col gap-1">
              <SeedWord seed={state.seed} className="font-serif text-piece italic text-ink-soft" />
            </div>
          ) : null}
          <p className="font-mono text-meta text-ink-faint">a word to start from, if you want one.</p>
          <MoreWaysIn hasContent={hasMoreWays}>
            {shownSeedThreads.length > 0 ? (
              <div className="flex flex-col divide-y divide-rule border-t border-rule">
                {shownSeedThreads.map((thread) => (
                  <SeedRow key={thread.id} thread={thread} me={state.me} />
                ))}
              </div>
            ) : null}
            {doors}
            {spoolSpent ? null : (
              /* The seed variant's button carries px-4; pull it to the
                 column's text edge like every other quiet action. */
              <div className="-ml-4">
                <NewThreadButton variant="seed" startWithSeed />
              </div>
            )}
          </MoreWaysIn>
        </div>
      )}
    </section>
  );
}
