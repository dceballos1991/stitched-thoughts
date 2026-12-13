// The start-a-thread entry as the first thing on home, above the
// tabs (wave 2b; wave-1 hero variant 1, the borderless line): one
// large serif writing line on the paper. While idle and empty it
// types sample openings with the typewriter-float primitive
// (`useAutoType` + `FloatInText` over the field, aria-hidden), pauses,
// and erases them, in a loop — never under reduced motion (one static
// sample stands as the placeholder then), never while focused, typed
// in, off screen, suspended behind the sheet, or the tab hidden.
// Focus and the words are written right there (the field itself is a
// FloatTextarea, so the writer's own letters float in too); Enter
// (shift+enter keeps a line break) or the small button opens the
// ordinary new-thread sheet prefilled through
// `NewThreadHeroOpener`, signed in or out (typing is allowed signed
// out; the sheet's write-first gate asks for a pen name only at
// publish, keeping the draft). Words typed here autosave as the
// resting new-thread draft, preserving any title, tags, form or
// signing already kept aside, exactly as the sheet's own autosave
// does. Two chips under the line carry today's givens (they replace
// the old today block lower on home): "continue today's line" opens
// the sheet pinned to today's line, and "use today's seed" opens it
// with the seed woven in at the end. At zero words left the line
// stills and today's givens stand readable without their doors.
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ArrowRight } from "lucide-react";
import { wordsLeftToday } from "@/domain/rules";
import type { Draft, NewThreadDraft } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { Button, FloatInText, FloatTextarea, cx, useAutoType, useMediaQuery, useToast } from "@/ui";
import { NewThreadHeroOpener, type HeroOpenIntent } from "@/features/compose";
import {
  DRAFT_DISCARD_FAILED_COPY,
  DRAFT_SAVE_DEBOUNCE_MS,
  DRAFT_SAVE_FAILED_COPY,
  textUsesSeed,
} from "@/features/compose/controls";
import { useTypingSound } from "@/features/compose/sound-hooks";
import { truncateWords } from "./format";

const EMPTY_DRAFTS: Draft[] = [];

/* Sample openings the idle line types for itself: concrete, plain,
   unfinished mid-sentence starts in the corpus voice, short enough
   to sit on one line. Today's seed joins the pool as a quoted
   fragment, which reads cleanly for any seed word. */
const SAMPLE_OPENINGS: readonly string[] = [
  "the ferry light stayed on long after",
  "she kept the blue cup by the sink and",
  "i did not mean to leave the gate open, but",
  "the attic smelled of cedar and rain",
  "we counted the jars twice before",
];

function sampleOpenings(seed: string): string[] {
  const samples = [...SAMPLE_OPENINGS];
  if (seed.trim() !== "") {
    samples.splice(2, 0, `\u201c${seed},\u201d she said, and kept`);
  }
  return samples;
}

/**
 * One quiet chip under the line naming a today-given and its action,
 * with the given itself set in serif italic inside the chip (the
 * line's own words, the seed word) so the choice is made sighted.
 * Styling follows the composer's option chips: filled sits sunken.
 */
function HeroChip({
  ariaLabel,
  filled = false,
  onClick,
  children,
}: {
  ariaLabel: string;
  filled?: boolean;
  onClick: () => void;
  children: ReactNode;
}): ReactNode {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      aria-label={ariaLabel}
      onClick={onClick}
      className={cx(
        "min-w-0 max-w-full",
        filled ? "bg-paper-sunken text-ink" : "text-ink-soft",
      )}
    >
      {children}
    </Button>
  );
}

/** At zero words left the line stills, as the old prompt did, and
 *  today's givens stay readable under it without their doors. */
function SpoolSpentNote({
  lineText,
  seed,
}: {
  lineText: string | null;
  seed: string;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-serif text-title italic text-ink-faint">no words left today.</p>
      {lineText !== null && lineText.trim() !== "" ? (
        <p className="font-serif text-piece italic text-ink-soft">{lineText}</p>
      ) : null}
      {seed !== "" ? (
        <p className="font-mono text-meta text-ink-faint">
          today&apos;s seed{" "}
          <span className="font-serif text-ui italic text-ink-soft">{seed}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The hero start-a-thread entry: a borderless writing line. The
 * hairline under it firms on focus, the small quiet button wakes
 * only once words exist, and today's givens ride as chips below.
 */
export function HeroEntry(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const seed = useStitched((state) => state.seed);
  const todayLine = useStitched((state) => state.dailyLine ?? null);
  const drafts = useStitched((state) => state.drafts ?? EMPTY_DRAFTS);
  const spoolSpent = me !== null && wordsLeftToday(me) === 0;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const typing = useTypingSound();

  const restingText =
    drafts.find((draft) => draft.kind === "new-thread")?.text ?? "";
  const [textValue, setTextValue] = useState(restingText);
  const dirtyRef = useRef(false);
  const saveNoticedRef = useRef(false);
  const draftsRef = useRef(drafts);
  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  /* Words kept aside in the sheet flow back into the untouched hero;
     words typed here are never overwritten by that flow. */
  useEffect(() => {
    if (!dirtyRef.current) {
      setTextValue(restingText);
    }
  }, [restingText]);

  /* Autosave (the composers' drafts-that-rest, idea 2): hero words
     rest on this device a breath after they settle, keeping any
     fields the resting draft already carries. Clearing the line
     discards the resting draft, once. */
  useEffect(() => {
    if (!dirtyRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      void (async () => {
        const resting = draftsRef.current.find(
          (draft): draft is NewThreadDraft => draft.kind === "new-thread",
        );
        if (textValue.trim() === "") {
          try {
            await client.discardDraft?.({ kind: "new-thread" });
            dirtyRef.current = false;
            saveNoticedRef.current = false;
          } catch {
            if (!saveNoticedRef.current) {
              saveNoticedRef.current = true;
              toast(DRAFT_DISCARD_FAILED_COPY);
            }
          }
          return;
        }
        try {
          await client.saveDraft?.({
            kind: "new-thread",
            form: resting?.form ?? "fragment",
            title: resting?.title ?? "",
            text: textValue,
            signature: resting?.signature ?? null,
            tags: resting?.tags !== undefined ? [...resting.tags] : [],
            lang: resting?.lang ?? null,
            ...(resting?.tagInput ? { tagInput: resting.tagInput } : {}),
            dailyLineId: resting?.dailyLineId ?? null,
            updatedAt: new Date().toISOString(),
          });
          saveNoticedRef.current = false;
        } catch {
          if (!saveNoticedRef.current) {
            saveNoticedRef.current = true;
            toast(DRAFT_SAVE_FAILED_COPY);
          }
        }
      })();
    }, DRAFT_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [client, textValue, toast]);

  const openerRef = useRef<((intent: HeroOpenIntent) => void) | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const hintId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-hero-hint`;
  const [focused, setFocused] = useState(false);
  /* After the sheet opens the idle loop rests until the writer
     returns to the line, so nothing types away behind the sheet. */
  const [suspended, setSuspended] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const update = (): void => {
      setPageVisible(document.visibilityState !== "hidden");
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    const el = sectionRef.current;
    if (el === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setOnScreen(true);
        } else if (entries.length > 0) {
          setOnScreen(false);
        }
      },
      { threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const samples = useMemo(() => sampleOpenings(seed), [seed]);
  const hasWords = textValue.trim() !== "";
  const idle =
    !focused &&
    !suspended &&
    !hasWords &&
    !reducedMotion &&
    pageVisible &&
    onScreen &&
    !spoolSpent;
  /* The idle loop runs on the typewriter-float primitive: the auto
     text paints over the empty field (aria-hidden, below) with each
     arrival floating in, so screen readers never meet it and real
     words replace it the moment they exist. The loop is gated by
     `idle` alone — focus, the tab hidden, off screen, suspended
     behind the sheet and reduced motion all pause it (reduced motion
     never starts it: one static sample stands as the placeholder). */
  const autoText = useAutoType(samples, {
    enabled: idle,
    typeMs: 62,
    eraseMs: 26,
    holdMs: 2400,
    gapMs: 650,
  });
  const placeholder =
    focused || hasWords
      ? "begin the thread..."
      : idle
        ? ""
        : (samples[0] ?? "begin the thread...");

  const openHero = (kind: "plain" | "line" | "seed"): void => {
    setSuspended(true);
    openerRef.current?.({
      text: textValue,
      dailyLineId:
        kind === "line" && todayLine !== null && todayLine.text.trim() !== ""
          ? todayLine.id
          : null,
      insertSeed: kind === "seed",
      liveSession: dirtyRef.current,
    });
  };

  /* The field is a FloatTextarea at title size (its mirrorClassName
     matches, so wrapped lines break where the native element breaks
     them); while idle, the auto-typed sample floats over it in the
     same box, placeholder-quiet, until focus or words take over. The
     empty field is one line tall, but a sample wraps to two on a
     phone — an invisible in-flow sizer wearing the same text reserves
     the wrapped height (and one line through the loop's empty gaps),
     with the field stretched over it while idle. */
  const renderField = (): ReactNode => (
    <div className="relative min-w-0 flex-1">
      {idle ? (
        <div
          aria-hidden="true"
          data-hero-sizer=""
          className="invisible font-serif text-title whitespace-pre-line"
        >
          {autoText}
          {"\u00a0"}
        </div>
      ) : null}
      <div className={idle ? "absolute inset-0" : undefined}>
        <FloatTextarea
          ref={inputRef}
          mirrorClassName="text-title"
          value={textValue}
          onValueChange={(next) => {
            dirtyRef.current = true;
            setTextValue(next);
          }}
          onInput={typing.onInput}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            typing.onKeyDown(event);
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              openHero("plain");
            }
          }}
          onFocus={() => {
            setFocused(true);
            setSuspended(false);
          }}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          aria-label="start a thread"
          aria-describedby={hintId}
          rows={1}
          autosize
          className="max-h-96 font-serif text-title"
        />
      </div>
      {idle ? (
        <div
          aria-hidden="true"
          data-hero-auto=""
          className="pointer-events-none absolute inset-0 font-serif text-title whitespace-pre-line italic text-ink-faint"
        >
          <FloatInText text={autoText} />
        </div>
      ) : null}
    </div>
  );

  const hasLine = todayLine !== null && todayLine.text.trim() !== "";
  const linePreview = todayLine !== null ? truncateWords(todayLine.text.trim(), 4) : null;
  const lineChip =
    hasLine && todayLine !== null && linePreview !== null ? (
      <HeroChip
        ariaLabel={`continue today's line: ${todayLine.text}.`}
        onClick={() => openHero("line")}
      >
        <span>continue today&apos;s line</span>
        <span className="min-w-0 max-w-44 truncate font-serif italic">
          &ldquo;{linePreview.hasMore ? `${linePreview.text}...` : linePreview.text}&rdquo;
        </span>
      </HeroChip>
    ) : null;
  const seedChip =
    seed !== "" ? (
      <HeroChip
        ariaLabel={`use today's seed, ${seed}.`}
        filled={textUsesSeed(textValue, seed)}
        onClick={() => openHero("seed")}
      >
        <span>use today&apos;s seed</span>
        <span className="font-serif italic">{seed}</span>
      </HeroChip>
    ) : null;
  const hasChips = lineChip !== null || seedChip !== null;
  const srHint = (
    <p id={hintId} className="sr-only">
      write the first words here. press enter to open a new thread sheet with them.
    </p>
  );

  return (
    <section
      ref={sectionRef}
      data-hero=""
      aria-label="start a thread"
      className="mb-10"
    >
      <NewThreadHeroOpener heroOpenRef={openerRef} />
      {spoolSpent ? (
        <SpoolSpentNote lineText={todayLine?.text ?? null} seed={seed} />
      ) : (
        <>
          <div className="border-b border-rule transition-colors duration-calm ease-ink focus-within:border-rule-strong">
            <div className="flex items-end gap-3 pb-2">
              {renderField()}
              <Button
                type="button"
                variant="quiet"
                size="sm"
                disabled={!hasWords}
                onClick={() => openHero("plain")}
                aria-label="open a new thread sheet with these words"
                className="shrink-0"
              >
                open thread
                <ArrowRight className="size-4" strokeWidth={1.25} aria-hidden="true" />
              </Button>
            </div>
          </div>
          {hasChips || hasWords ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {lineChip}
              {seedChip}
              {hasWords ? (
                <span
                  aria-hidden="true"
                  className="ml-auto hidden font-mono text-meta text-ink-faint sm:inline"
                >
                  enter to open.
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {srHint}
    </section>
  );
}
