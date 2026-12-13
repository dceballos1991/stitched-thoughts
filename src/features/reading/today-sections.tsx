"use client";

// Today's givens as two plain sections below the hero start box and
// above the tabs (restored from the pre-wave-2b today block, with the
// hierarchy straightened): each is one quiet stack — a micro heading,
// the given itself, then its one action. No collapse, no disclosure,
// no boxed chips: the line stands quoted in serif italic with its
// "continue it." door, and the seed word stands large with its
// definition shown by default and one door into a thread started
// from it. The data carries no author or time for the line and no
// part of speech for the seed, so neither section invents one. At
// zero words left (signed in) a door that only apologises is a false
// door: the line's door gives way to "no words left today." and the
// seed door says the same in its own place.
import { useEffect } from "react";
import { localDate, wordsLeftToday } from "@/domain/rules";
import { useStitched } from "@/data/provider";
import { useSoundOptional } from "@/ui";
import { DailyLineButton, NewThreadButton } from "@/features/compose";

const SEED_HEARD_KEY = "st-seed-heard";

/** Today's line: the given quoted, then the one "continue it." door. */
function TodaysLineSection(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const line = state.dailyLine ?? null;
  if (line === null || line.text.trim() === "") {
    return null;
  }
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;
  return (
    <section data-todays-line="" aria-label="today's line" className="flex flex-col gap-3">
      <h2 className="font-mono text-micro uppercase text-ink-faint">today&apos;s line</h2>
      <p className="font-serif text-piece italic text-ink">&quot;{line.text}&quot;</p>
      {spoolSpent ? (
        <p className="font-mono text-ui text-ink-soft">no words left today.</p>
      ) : (
        /* The sm door carries px-3; pull it to the column's text edge
           like every other quiet action. */
        <div className="-ml-3">
          <DailyLineButton />
        </div>
      )}
    </section>
  );
}

/** The gloss as one quiet line under the word; a gloss already stopped keeps its stop. */
function glossLine(gloss: string): string {
  return /[.!?]+$/u.test(gloss) ? gloss : `${gloss}.`;
}

/**
 * Today's seed: the word large, its definition open by default in a
 * quiet line (no tap needed to meet it; without a gloss the old
 * invitation stands in its place), then the one door into a thread
 * started from the word. The reveal sounds once on the first showing
 * of the local day, as the seed strip always did.
 */
function TodaysSeedSection(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const sound = useSoundOptional();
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

  if (seedWord === "") {
    return null;
  }
  const gloss = state.seedGloss ?? null;
  return (
    <section data-todays-seed="" aria-label="today's seed" className="flex flex-col gap-3">
      <h2 className="font-mono text-micro uppercase text-ink-faint">today&apos;s seed</h2>
      <p className="font-serif text-title italic text-ink">{seedWord}</p>
      {gloss !== null && gloss !== "" ? (
        <p className="font-mono text-meta text-ink-faint">{glossLine(gloss)}</p>
      ) : (
        <p className="font-mono text-meta text-ink-faint">a word to start from, if you want one.</p>
      )}
      {/* The seed door carries px-4; pull it to the column's text edge
         like every other quiet action. At zero words left the door
         itself stands down to "no words left today." */}
      <div className="-ml-4">
        <NewThreadButton variant="seed" startWithSeed />
      </div>
    </section>
  );
}

/**
 * The two today sections between the hero start box and the tabs:
 * today's line first, then the seed, a generous breath between them.
 * Renders nothing when neither given is carried.
 */
export function TodaySections(): React.ReactNode {
  const hasLine = useStitched((state) => {
    const line = state.dailyLine ?? null;
    return line !== null && line.text.trim() !== "";
  });
  const hasSeed = useStitched((state) => state.seed !== "");
  if (!hasLine && !hasSeed) {
    return null;
  }
  return (
    <div data-today-sections="" className="mb-8 flex flex-col gap-10 sm:mb-10">
      <TodaysLineSection />
      <TodaysSeedSection />
    </div>
  );
}
