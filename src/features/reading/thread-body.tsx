"use client";

// The reveal (DESIGN.md "The reveal — v2 decisions"): one flowing text column
// whose stitches share the column's left edge, with the seam, knots and
// stitch numbers hanging outside that edge to the left. Two tiers: hovering
// the thread lights the whole seam; hovering, focusing or tapping a stitch
// washes it, dims the others (opacity-60), and
// opens its note — wide screens in the left margin beside the knot, narrower
// screens directly below the active stitch at full column width, so the note
// never covers the stitch it reveals. Blocked hands' stitches never render.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countWords, threadColors, visibleStitches } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import type { StitchedClient } from "@/data/client";
import { Button, Popover, PopoverContent, useMediaQuery, useSoundOptional, useToast, type ThreadIndex } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { FollowButton, PenNameLink } from "@/features/people";
import { ago, errorToastCopy, wordsLabel, type DisplayStitch } from "./format";
import { KnotMark } from "./knot-mark";

const POEM_FORMS = new Set(["poem", "lyric"]);

type Stitch = Thread["stitches"][number];

function bylineName(stitch: Stitch): string {
  if (stitch.isMine) {
    return stitch.signature === "named" && stitch.penName !== null
      ? `you, as ${stitch.penName}`
      : "you, as anonymous";
  }
  return stitch.signature === "named" && stitch.penName !== null ? stitch.penName : "Anonymous";
}

export function ThreadBody({
  thread,
  stitches,
  me,
  client,
  now,
}: {
  thread: Thread;
  stitches: DisplayStitch[];
  me: Me | null;
  client: StitchedClient;
  now: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [threadHovered, setThreadHovered] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // After Report/Block settles the reveal, the next mouse move inside an
  // article re-arms it (flows#17) instead of waiting for a fresh mouseenter.
  const rearmRef = useRef(false);
  const toast = useToast();
  const sound = useSoundOptional();
  // The margin note needs ~300px of page margin: only wide enough viewports
  // get it; everywhere else the note sits below the stitch instead. Beside
  // the knot it stops clear of the knot and its number (mr-14 below).
  const sideNote = useMediaQuery("(min-width: 1280px)");

  const colors = useMemo(() => threadColors(thread), [thread]);
  const visibleTotal = visibleStitches(thread, me).length;
  const hiddenCount = thread.stitches.length - visibleTotal;
  const total = visibleTotal;
  const preLine = POEM_FORMS.has(thread.form);
  const lastShown = stitches[stitches.length - 1];
  const showsSeamEnding = lastShown !== undefined && lastShown.index === visibleTotal - 1;

  const settle = useCallback(() => {
    setActive(null);
    setPinned(null);
  }, []);

  const settleFromAction = useCallback(() => {
    rearmRef.current = true;
    settle();
  }, [settle]);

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
    } else {
      setActive(index);
      setPinned(index);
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
        setThreadHovered(false);
        rearmRef.current = false;
        if (pinned === null) {
          setActive(null);
        }
      }}
      onBlur={(event) => {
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

        const note = (
          <Popover
            modal={false}
            open={isActive}
            onOpenChange={(open) => {
              if (!open) {
                // The SDK treats a press on the knot itself as outside the
                // note; while this stitch is pinned, ignore that close so
                // the knot's own click can toggle it off (flows#16). Our
                // Escape / outside-tap / blur handlers settle pinned notes.
                if (pinned === index) {
                  return;
                }
                // Only settle if this stitch is still the active one, so a
                // late close from the previous stitch can't kill a new reveal.
                setActive((prev) => (prev === index ? null : prev));
                setPinned((prev) => (prev === index ? null : prev));
              }
            }}
          >
            <PopoverContent
              inline
              variant="note"
              initialFocus="none"
              className={
                sideNote
                  ? "absolute top-0 right-full z-30 mr-14 w-72"
                  : "mt-3 w-full"
              }
              aria-label={`stitch ${index + 1} of ${total} by ${name}`}
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  {original.isMine ? (
                    <span className="min-w-0 font-mono text-ui text-ink-soft">{name}</span>
                  ) : original.signature === "named" && original.penName !== null ? (
                    <PenNameLink
                      penName={original.penName}
                      className="min-w-0 truncate font-mono text-ui text-thread"
                    />
                  ) : (
                    <span className="min-w-0 font-mono text-ui text-ink-soft">Anonymous</span>
                  )}
                  {canAct && original.signature === "named" && original.penName !== null ? (
                    <FollowButton penName={original.penName} />
                  ) : null}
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
                {canAct ? (
                  <div className="flex items-center gap-4">
                    <Button
                      variant="quiet"
                      size="sm"
                      className="px-0"
                      onClick={async () => {
                        try {
                          await client.report(original.id);
                          toast("reported.");
                          settleFromAction();
                        } catch (error) {
                          fail(error);
                        }
                      }}
                    >
                      Report
                    </Button>
                    <Button
                      variant="quiet"
                      size="sm"
                      className="px-0"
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
                      Block
                    </Button>
                  </div>
                ) : null}
              </div>
            </PopoverContent>
          </Popover>
        );

        return (
          <article
            key={original.id}
            data-thread={color}
            data-stitch-index={index}
            {...(isActive ? { "data-active": "true" } : {})}
            {...(isDimmed ? { "data-dimmed": "true" } : {})}
            className={`relative flex transition-opacity duration-slow ease-ink ${isDimmed ? "opacity-60" : ""}`}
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
            onFocus={() => reveal(index)}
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
                data-knot={index}
                {...(isActive ? { "data-active": "true" } : {})}
                className="group absolute -top-2 -left-3 z-20 flex size-11 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none sm:-left-6"
                onClick={() => togglePin(index)}
                onPointerEnter={(event) => {
                  /* Brush the knot: mouse only (never a touch scroll), and
                     focus-only under reduced motion (docs/SOUND.md). The
                     engine enforces the same gates and per-knot lockout. */
                  if (event.pointerType !== "mouse" || sound?.focusOnlyHover) {
                    return;
                  }
                  sound?.play("knot.hover", { thread: threadIndex, via: "hover" });
                }}
                onFocus={() => {
                  sound?.play("knot.hover", { thread: threadIndex, keyboardFocus: true, via: "focus" });
                }}
              >
                <KnotMark
                  revealed={seamLit}
                  className="rounded-full group-focus-visible:outline-1 group-focus-visible:outline-ink group-focus-visible:outline-offset-2"
                />
              </button>
              <span
                aria-hidden="true"
                data-stitch-number=""
                className={`absolute top-3.5 -left-3 -ml-1 -translate-x-full -translate-y-1/2 font-mono text-micro text-ink-faint transition-opacity duration-slow ease-ink sm:-left-6 sm:-ml-3 ${
                  isActive ? "opacity-100" : "opacity-0"
                }`}
              >
                {index + 1}
              </span>

              {sideNote ? note : null}
            </div>

            {/* The stitch itself, flowing as one text with the others. A
                touch tap on the text switches or settles like a knot tap. */}
            <div className={`min-w-0 flex-1 ${index > 0 ? "mt-2" : ""}`}>
              <div
                data-stitch-text=""
                className={`-mx-1 rounded-xs px-1 transition-colors duration-slow ease-ink ${
                  isActive ? "bg-thread/8" : "bg-transparent"
                }`}
                onPointerUp={(event) => {
                  if (event.pointerType !== "mouse") {
                    togglePin(index);
                  }
                }}
              >
                <p
                  className={`font-serif text-piece text-ink ${preLine ? "whitespace-pre-line" : ""}`}
                >
                  {original.text}
                </p>
              </div>
              {sideNote ? null : note}
            </div>
          </article>
        );
      })}

      {showsSeamEnding ? (
        <div aria-hidden="true" data-seam-ending={thread.knottedAt !== null ? "knotted" : "open"} className="relative h-8">
          {thread.knottedAt !== null ? (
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

      {hiddenCount > 0 ? (
        <p className="mt-4 font-mono text-meta text-ink-faint">
          {hiddenCount === 1 ? "1 stitch hidden" : `${hiddenCount} stitches hidden`}
        </p>
      ) : null}
    </div>
  );
}

