"use client";

// The reveal (DESIGN.md "The reveal — v2 decisions"): one flowing text column
// whose stitches share the column's left edge, with the seam, knots and
// stitch numbers hanging outside that edge to the left. Two tiers: hovering
// the thread lights the whole seam; hovering, focusing or tapping a stitch
// washes it, dims the others to ink-soft (never opacity on reading text, so
// the dimmed stitches keep AA contrast), and
// opens its note — wide screens in the left margin beside the knot, narrower
// screens directly below the active stitch at full column width, so the note
// never covers the stitch it reveals. Blocked hands' stitches never render.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { canSplitFrom, collapseBlankLines, countWords, threadColors, visibleStitches } from "@/domain/rules";
import { errorCode } from "@/data/errors";
import type { Me, Thread } from "@/domain/types";
import type { StitchedClient } from "@/data/client";
import { Button, useMediaQuery, useSoundOptional, useToast, type ThreadIndex } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { FollowButton, PenNameLink } from "@/features/people";
import { ShareStitchButton } from "@/features/share";
import { InviteAuthorButton } from "./invite-control";
import { ago, errorToastCopy, threadLangAttrs, wordsLabel, type DisplayStitch } from "./format";
import { ForkRail, type ForkRailStrand } from "./fork-rail";
import { KnotMark } from "./knot-mark";

const POEM_FORMS = new Set(["poem", "lyric"]);

/**
 * Dispatched on window when a composer's read-back view opens (flows#6):
 * every mounted thread body settles its reveal, so no stitch note from
 * the page thread floats behind the read-back typeset.
 */
export const READBACK_OPEN_EVENT = "st-readback-open";

type Stitch = Thread["stitches"][number];

function bylineName(stitch: Stitch): string {
  if (stitch.isMine) {
    return stitch.signature === "named" && stitch.penName !== null
      ? `you, as ${stitch.penName}`
      : "you, as anonymous";
  }
  return stitch.signature === "named" && stitch.penName !== null ? stitch.penName : "anonymous";
}

export function ThreadBody({
  thread,
  stitches,
  me,
  client,
  now,
  newSinceIndex = null,
  landingWash = false,
  totalStitches,
  seamKnotted,
  forkSlot = null,
  forkAfterIndex = null,
  onStartStrand,
  forkRail = null,
  ribbonReserveFirst = false,
}: {
  thread: Thread;
  stitches: DisplayStitch[];
  me: Me | null;
  client: StitchedClient;
  now: string;
  /** Visible index of the first stitch new since I last read; null shows no rule. */
  newSinceIndex?: number | null;
  /** Wash the new stitches once (a landing from the feed or the bell), then settle. */
  landingWash?: boolean;
  /**
   * Stitches on the strand being read (ST2): the note's "stitch n of N"
   * and the seam ending count the shown path, not the whole thread.
   * Defaults to the whole visible thread (cards, unsplit reading).
   */
  totalStitches?: number;
  /** Whether the shown strand ends knotted; defaults to the thread's knot. */
  seamKnotted?: boolean;
  /** Rendered in the column after the stitch at `forkAfterIndex` (the fork chooser). */
  forkSlot?: ReactNode;
  forkAfterIndex?: number | null;
  /**
   * The stitch note's quiet "start a strand from here." door (ST2);
   * shown only when `canSplitFrom` allows. Absent on cards.
   */
  onStartStrand?: (stitch: Stitch) => void;
  /**
   * A split card's forking rail (feed cards only): below the last
   * shown stitch the seam parts into one dyed strand per ending
   * instead of the plain seam ending. Null (the full page, unsplit
   * cards) keeps the ending exactly as before.
   */
  forkRail?: readonly ForkRailStrand[] | null;
  /**
   * The keep ribbon hangs over this column's top right on a signed-in
   * card with no title row to hold it (see ribbonReservation in
   * thread-view): plant a float spacer as the first stitch's first
   * child so its first lines wrap clear of the ribbon. The spacer must
   * sit inside this stitch's own text flow — a float outside the flex
   * item would never shorten these line boxes.
   */
  ribbonReserveFirst?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [threadHovered, setThreadHovered] = useState(false);
  // A share or invite sheet opened from the note hides the note while it
  // is up (flows#6) without unmounting it — the sheet's state lives in
  // the note's buttons, so settling here would close the sheet itself.
  const [sheetOpen, setSheetOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // After Report/Block settles the reveal, the next mouse move inside an
  // article re-arms it (flows#17) instead of waiting for a fresh mouseenter.
  const rearmRef = useRef(false);
  // Sound gates for knot.hover (docs/SOUND.md): only real pointer movement
  // sounds, never while scrolling and never from a layout shift sliding a
  // knot under a parked cursor. Input modality decides whether a focus
  // pluck counts as keyboard focus (sound#15); a pageshow focus
  // restoration never sounds (sound#12).
  const lastScrollAtRef = useRef(0);
  const lastPointerMoveAtRef = useRef(0);
  const modalityRef = useRef<"keyboard" | "pointer" | "none">("none");
  const suppressFocusSoundUntilRef = useRef(0);
  const toast = useToast();
  const sound = useSoundOptional();
  // The margin note needs ~300px of page margin: only wide enough viewports
  // get it; everywhere else the note sits below the stitch instead. Beside
  // the knot it stops clear of the knot and its number (mr-14 below).
  const sideNote = useMediaQuery("(min-width: 1280px)");

  const colors = useMemo(() => threadColors(thread), [thread]);
  const visibleTotal = visibleStitches(thread, me).length;
  const hiddenCount = thread.stitches.length - visibleTotal;
  /* A strand reading counts its own path (ST2); legacy readers count
     the whole visible thread exactly as before. */
  const total = totalStitches ?? visibleTotal;
  const seamIsKnotted = seamKnotted ?? thread.knottedAt !== null;
  const preLine = POEM_FORMS.has(thread.form);
  const lastShown = stitches[stitches.length - 1];
  const showsSeamEnding = lastShown !== undefined && lastShown.index === total - 1;

  // The note owns any sheet opened from it (share/invite); settling
  // unmounts the note and would close that sheet. Mirror the flag into
  // a ref so every settle path (blur, pointer-leave, Escape, read-back)
  // can stand down while a sheet is up (thread F1).
  const sheetOpenRef = useRef(false);
  useEffect(() => {
    sheetOpenRef.current = sheetOpen;
  }, [sheetOpen]);

  const settle = useCallback(() => {
    if (sheetOpenRef.current) {
      return;
    }
    setActive(null);
    setPinned(null);
  }, []);

  const settleFromAction = useCallback(() => {
    rearmRef.current = true;
    settle();
  }, [settle]);

  // Track scroll, real pointer movement and input modality for the knot
  // sound gates above. Passive listeners; removed on unmount.
  useEffect(() => {
    const onScroll = () => {
      lastScrollAtRef.current = Date.now();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "mouse") {
        lastPointerMoveAtRef.current = Date.now();
      }
    };
    const onPointerDown = () => {
      modalityRef.current = "pointer";
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        modalityRef.current = "keyboard";
      }
    };
    const onPageShow = () => {
      modalityRef.current = "none";
      lastPointerMoveAtRef.current = 0;
      suppressFocusSoundUntilRef.current = Date.now() + 1000;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onScroll, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onScroll);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  // Escape settles the thread back to monochrome, wherever focus sits.
  useEffect(() => {
    if (active === null) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        settle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, settle]);

  // Opening a composer's read-back view settles the reveal (flows#6).
  useEffect(() => {
    const onReadBackOpen = () => settle();
    window.addEventListener(READBACK_OPEN_EVENT, onReadBackOpen);
    return () => window.removeEventListener(READBACK_OPEN_EVENT, onReadBackOpen);
  }, [settle]);

  // Tapping outside a pinned stitch settles it (touch reveal).
  useEffect(() => {
    if (pinned === null) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const root = containerRef.current;
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) {
        settle();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [pinned, settle]);

  const reveal = (index: number) => {
    setActive(index);
    setPinned(null);
  };

  const togglePin = (index: number) => {
    if (active === index && pinned === index) {
      settle();
      return;
    }
    setActive(index);
    setPinned(index);
    /* Narrow screens mount the note in-flow below the stitch: centre the
       stitch on pin (as keyboard focus already does) so the note opens
       in view instead of below the fold or under the sticky header. */
    if (!sideNote) {
      containerRef.current
        ?.querySelector(`[data-stitch-index="${index}"]`)
        ?.scrollIntoView?.({ block: "center" });
    }
  };

  const fail = (error: unknown) => {
    toast(errorToastCopy(error));
  };

  return (
    <div
      ref={containerRef}
      className="pt-2"
      data-thread-body=""
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") {
          setThreadHovered(true);
        }
      }}
      onPointerLeave={() => {
        if (sheetOpenRef.current) {
          return;
        }
        setThreadHovered(false);
        rearmRef.current = false;
        if (pinned === null) {
          setActive(null);
        }
      }}
      onBlur={(event) => {
        if (sheetOpenRef.current) {
          return;
        }
        if (pinned === null && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setActive(null);
        }
      }}
    >
      {stitches.map(({ stitch: original, index }) => {
        const color = colors.get(original.hand) ?? 1;
        const threadIndex = Math.min(6, Math.max(1, Math.round(color))) as ThreadIndex;
        const isActive = active === index;
        const isDimmed = active !== null && !isActive;
        // Tier 1 (thread hovered, nothing active) lights the whole seam;
        // tier 2 lights only the active stitch's segment, knot and number.
        const seamLit = isActive || (threadHovered && active === null);
        const name = bylineName(original);
        const words = countWords(original.text);
        const when = ago(original.createdAt, now).short;
        const canAct = me !== null && !original.isMine;

        // The note mounts only for the active stitch, as a plain sheet
        // (role="group", linked from its knot by aria-controls) — never
        // through a focus-trapping popover, so Tab always leaves a
        // control-less note (a11y#1) and inactive stitches cost no DOM
        // (perf#10). Escape / outside-tap / blur above settle it.
        const noteId = `stitch-note-${thread.id}-${index}`;
        const note = isActive ? (
          <div
            id={noteId}
            role="group"
            data-stitch-note=""
            className={`rounded-xs border border-rule border-l-2 border-l-thread bg-paper-raised p-4 text-ink shadow-float ${
              sheetOpen ? "hidden" : sideNote ? "absolute top-0 right-full z-30 mr-14 w-72" : "mt-3 w-full"
            }`}
          >
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  {original.isMine ? (
                    <span className="min-w-0 font-mono text-ui text-ink-soft">{name}</span>
                  ) : original.signature === "named" && original.penName !== null ? (
                    <PenNameLink
                      penName={original.penName}
                      className="min-w-0 truncate font-mono text-ui text-thread"
                    />
                  ) : (
                    <span className="min-w-0 font-mono text-ui text-ink-soft">{name}</span>
                  )}
                  <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-x-1">
                    {canAct && original.signature === "named" && original.penName !== null ? (
                      <FollowButton penName={original.penName} />
                    ) : null}
                    {original.signature === "named" && original.penName !== null ? (
                      <InviteAuthorButton
                        thread={thread}
                        penName={original.penName}
                        onOpenChange={setSheetOpen}
                      />
                    ) : null}
                  </div>
                </div>
                {original.signature === "named" && original.penName !== null && original.handMark ? (
                  <HandMarkView
                    mark={original.handMark}
                    penName={original.penName}
                    size="note"
                    replay={isActive}
                  />
                ) : null}
                <p className="flex flex-wrap items-center gap-y-1 font-mono text-meta text-ink-faint">
                  {[`stitch ${index + 1} of ${total}`, wordsLabel(words), when].map((part, partIndex, parts) => (
                    <span key={partIndex} className="inline-flex items-center whitespace-nowrap">
                      {part}
                      {partIndex < parts.length - 1 ? (
                        <span aria-hidden="true" className="mx-2">
                          ·
                        </span>
                      ) : null}
                    </span>
                  ))}
                </p>
                {onStartStrand !== undefined && canSplitFrom(thread, original.id, me) ? (
                  <div className="flex flex-wrap items-center gap-x-4">
                    <Button
                      variant="quiet"
                      size="sm"
                      glyph="arrow-right"
                      className="-ml-3 px-3 pointer-coarse:min-h-11"
                      data-start-strand={original.id}
                      onClick={() => {
                        onStartStrand(original);
                        settleFromAction();
                      }}
                    >
                      start a strand from here.
                    </Button>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-4">
                  <ShareStitchButton
                    thread={thread}
                    stitch={original}
                    index={index}
                    total={total}
                    me={me}
                    onOpenChange={setSheetOpen}
                  />
                  {canAct ? (
                    <>
                    <Button
                      variant="muted"
                      size="sm"
                      className="px-0 pointer-coarse:min-h-11"
                      onClick={async () => {
                        try {
                          await client.report(original.id);
                          toast("reported.");
                          settleFromAction();
                        } catch (error) {
                          /* A repeat report is refused by the client state
                             (not-allowed here can only mean the duplicate);
                             say so quietly instead of the generic failure. */
                          if (errorCode(error) === "not-allowed") {
                            toast("already reported.");
                            settleFromAction();
                          } else {
                            fail(error);
                          }
                        }
                      }}
                    >
                      report
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      className="px-0 pointer-coarse:min-h-11"
                      onClick={async () => {
                        try {
                          await client.block({ threadId: thread.id, hand: original.hand });
                          toast("blocked. you won't see this hand.");
                          settleFromAction();
                        } catch (error) {
                          fail(error);
                        }
                      }}
                    >
                      block
                    </Button>
                    </>
                  ) : null}
                </div>
              </div>
          </div>
        ) : null;

        const isNew = newSinceIndex !== null && index >= newSinceIndex;
        const isLandingWash = landingWash && isNew;

        return (
          <Fragment key={original.id}>
          {isNew && index === newSinceIndex ? (
            <div data-new-since-rule="" className="mb-3 mt-5 flex items-center gap-3">
              <span aria-hidden="true" className="h-px flex-1 bg-rule-strong" />
              <span className="font-mono text-meta text-ink-faint">new since you last read</span>
              <span aria-hidden="true" className="h-px flex-1 bg-rule-strong" />
            </div>
          ) : null}
          <article
            key={original.id}
            {...threadLangAttrs(thread)}
            data-thread={color}
            data-stitch-index={index}
            {...(isActive ? { "data-active": "true" } : {})}
            {...(isDimmed ? { "data-dimmed": "true" } : {})}
            {...(isNew ? { "data-new-stitch": "true" } : {})}
            className="relative flex"
            onPointerEnter={(event) => {
              // Touch taps fire a synthetic mouseenter first; only a real
              // mouse hover reveals (flows#16).
              if (event.pointerType === "mouse") {
                reveal(index);
              }
            }}
            onPointerMove={(event) => {
              if (event.pointerType === "mouse" && rearmRef.current && active === null) {
                rearmRef.current = false;
                reveal(index);
              }
            }}
            onFocus={(event) => {
              reveal(index);
              // Keyboard focus near a viewport edge can leave the note
              // below the fold; centre the stitch so its note is in view
              // (a11y#25). Pointer focus never jumps the page.
              if (modalityRef.current === "keyboard") {
                event.currentTarget.scrollIntoView?.({ block: "center" });
              }
            }}
          >
            {/* Gutter anchor at the text edge (zero width, so nothing is
                indented): seam segments, the knot and the number for this
                stitch hang outside the edge to the left — in the column's
                side padding on phone (0.75rem), 1.5rem left from sm up.
                The number sits left of the knot. */}
            <div className="relative w-0 shrink-0">
              <span
                aria-hidden="true"
                data-seam=""
                className="absolute inset-y-0 -left-3 w-px -translate-x-1/2 bg-rule-strong sm:-left-6"
              />
              <span
                aria-hidden="true"
                data-seam-segment=""
                className={`absolute inset-y-0 -left-3 w-px -translate-x-1/2 bg-thread transition-opacity duration-slow ease-ink sm:-left-6 ${
                  seamLit ? "opacity-100" : "opacity-0"
                }`}
              />
              <button
                type="button"
                aria-label={`stitch ${index + 1} of ${total} by ${name}`}
                aria-expanded={isActive}
                {...(isActive ? { "aria-controls": noteId } : {})}
                data-knot={index}
                {...(isActive ? { "data-active": "true" } : {})}
                className="group absolute -top-2 -left-3 z-20 flex size-11 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none sm:-left-6"
                onClick={() => togglePin(index)}
                onPointerEnter={(event) => {
                  /* Brush the knot: mouse only (never a touch scroll), and
                     focus-only under reduced motion (docs/SOUND.md). The
                     engine enforces the same gates and per-knot lockout.
                     Only real pointer movement sounds: a pointerenter with
                     no recent movement is a layout shift under a parked
                     cursor (sound#9), and within 150ms of scrolling the
                     engine drops the pluck (sound#3). */
                  if (event.pointerType !== "mouse" || sound?.focusOnlyHover) {
                    return;
                  }
                  const now = Date.now();
                  if (now - lastPointerMoveAtRef.current >= 1000) {
                    return;
                  }
                  sound?.play("knot.hover", {
                    thread: threadIndex,
                    knotId: `${thread.id}:${index}`,
                    via: "hover",
                    scrolling: now - lastScrollAtRef.current < 150,
                  });
                }}
                onFocus={() => {
                  /* Keyboard focus only when the last input really was the
                     keyboard (sound#15): a mouse click focuses too, and a
                     pageshow restoration is not an action at all (#12). */
                  if (Date.now() < suppressFocusSoundUntilRef.current) {
                    return;
                  }
                  const keyboard = modalityRef.current === "keyboard";
                  sound?.play("knot.hover", {
                    thread: threadIndex,
                    knotId: `${thread.id}:${index}`,
                    keyboardFocus: keyboard,
                    via: keyboard ? "keyboard" : "focus",
                  });
                }}
              >
                {/* Focus ring hugs the disc: -4px pulls the 20px box outline
                    in to the knot's edge (the button's own outline is off). */}
                <KnotMark
                  revealed={seamLit}
                  className="rounded-full group-focus-visible:outline-2 group-focus-visible:outline-ink group-focus-visible:-outline-offset-4"
                />
              </button>
              <span
                aria-hidden="true"
                data-stitch-number=""
                className={`absolute top-3.5 -left-3 -ml-3 -translate-x-full -translate-y-1/2 font-mono text-micro text-ink-faint transition-opacity duration-slow ease-ink sm:-left-6 ${
                  isActive ? "opacity-100" : "opacity-0"
                }`}
              >
                {index + 1}
              </span>

              {sideNote ? note : null}
            </div>

            {/* The stitch itself, flowing as one text with the others. A
                touch tap on the text switches or settles like a knot tap. */}
            <div className={`min-w-0 flex-1 ${index > 0 ? "mt-4" : ""}`}>
              <div
                data-stitch-text=""
                {...(isLandingWash ? { "data-landing-wash": "true" } : {})}
                className={`-mx-1 rounded-xs px-1 transition-colors duration-slow ease-ink ${
                  isActive || isLandingWash ? "bg-thread-wash" : "bg-transparent"
                }`}
                onPointerUp={(event) => {
                  if (event.pointerType !== "mouse") {
                    togglePin(index);
                  }
                }}
              >
                <p
                  className={`font-serif text-piece wrap-anywhere ${isDimmed ? "text-ink-soft" : "text-ink"}`}
                >
                  {preLine ? (
                    /* Verse lines each carry the hanging indent, so a
                       long line's wrapped continuation steps ~1em in
                       under its first words. The newline stays in the
                       text (tests and copy read it), whitespace
                       collapsing inside each block line. */
                    collapseBlankLines(original.text)
                      .split("\n")
                      .map((line, lineIndex, lines) => (
                        <span key={lineIndex} className="block hanging-indent">
                          {ribbonReserveFirst && index === stitches[0]?.index && lineIndex === 0 ? (
                            <span aria-hidden="true" data-ribbon-spacer="" className="float-right ml-2 h-12 w-14" />
                          ) : null}
                          {line === "" ? "\u00A0" : line}
                          {lineIndex < lines.length - 1 ? "\n" : null}
                        </span>
                      ))
                  ) : (
                    <>
                      {ribbonReserveFirst && index === stitches[0]?.index ? (
                        <span aria-hidden="true" data-ribbon-spacer="" className="float-right ml-2 h-12 w-14" />
                      ) : null}
                      {collapseBlankLines(original.text)}
                    </>
                  )}
                </p>
              </div>
              {sideNote ? null : note}
            </div>
          </article>
          {forkSlot !== null && forkAfterIndex !== null && index === forkAfterIndex ? (
            <div data-fork-slot="" className="my-6">
              {forkSlot}
            </div>
          ) : null}
          </Fragment>
        );
      })}

      {forkRail !== null && forkRail.length > 1 ? (
        <div aria-hidden="true" data-fork-ending="" className="relative h-15 sm:h-18">
          <ForkRail
            strands={forkRail}
            lit={threadHovered && active === null}
            className="absolute top-0 -left-3 w-12 -translate-x-1/2 sm:-left-6 sm:w-14"
          />
        </div>
      ) : showsSeamEnding ? (
        <div aria-hidden="true" data-seam-ending={seamIsKnotted ? "knotted" : "open"} className="relative h-5">
          {seamIsKnotted ? (
            <>
              <span className="absolute top-0 -left-3 h-3 w-px -translate-x-1/2 bg-rule-strong sm:-left-6" />
              <span className="absolute top-2 -left-3 -translate-x-1/2 sm:-left-6">
                <KnotMark variant="closing" />
              </span>
            </>
          ) : (
            <>
              <span className="absolute top-0 -left-3 h-2 w-px -translate-x-1/2 border-l border-dashed border-rule-strong opacity-70 sm:-left-6" />
              <span className="absolute top-2.5 -left-3 h-2 w-px -translate-x-1/2 border-l border-dashed border-rule-strong opacity-40 sm:-left-6" />
              <span className="absolute top-5 -left-3 h-2 w-px -translate-x-1/2 border-l border-dashed border-rule-strong opacity-20 sm:-left-6" />
            </>
          )}
        </div>
      ) : null}

      {/* The hidden count belongs to whole-thread reading; a strand
          reading's absences are other strands, not hidden hands. */}
      {totalStitches === undefined && hiddenCount > 0 ? (
        <p className="mt-4 font-mono text-meta text-ink-faint">
          {hiddenCount === 1 ? "1 stitch hidden" : `${hiddenCount} stitches hidden`}
        </p>
      ) : null}
    </div>
  );
}

