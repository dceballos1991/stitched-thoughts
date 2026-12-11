"use client";

// The reveal (DESIGN.md "The reveal — v2 decisions"): one flowing text column
// with a hanging seam in the left margin and a knot at the start of each
// stitch. Two tiers: hovering the thread lights the whole seam; hovering,
// focusing or tapping a stitch washes it, dims the others (opacity-60), and
// opens its note — wide screens in the left margin beside the knot, narrower
// screens directly below the active stitch at full column width, so the note
// never covers the stitch it reveals. Blocked hands' stitches never render.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countWords, threadColors, visibleStitches } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import type { StitchedClient } from "@/data/client";
import { Button, Popover, PopoverContent, useMediaQuery, useToast } from "@/ui";
import { ago, errorToastCopy, wordsLabel, type DisplayStitch } from "./format";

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
  // The margin note needs ~300px of page margin: only wide enough viewports
  // get it; everywhere else the note sits below the stitch instead.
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
        const isActive = active === index;
        const isDimmed = active !== null && !isActive;
        // Tier 1 (thread hovered, nothing active) lights the whole seam;
        // tier 2 lights only the active stitch's segment, knot and number.
        const seamLit = isActive || (threadHovered && active === null);
        const name = bylineName(original);
        const words = countWords(original.text);
        const when = ago(original.createdAt, now).short;
        const following =
          me !== null &&
          original.signature === "named" &&
          original.penName !== null &&
          me.following.includes(original.penName);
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
                  ? "absolute top-0 right-full z-30 mr-3 w-72"
                  : "mt-3 w-full"
              }
              aria-label={`stitch ${index + 1} of ${total} by ${name}`}
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  {original.isMine ? (
                    <span className="min-w-0 font-mono text-ui text-ink-soft">{name}</span>
                  ) : original.signature === "named" && original.penName !== null ? (
                    <span className="min-w-0 truncate font-mono text-ui text-thread">
                      {original.penName}
                    </span>
                  ) : (
                    <span className="min-w-0 font-mono text-ui text-ink-soft">Anonymous</span>
                  )}
                  {canAct && original.signature === "named" && original.penName !== null ? (
                    <Button
                      variant="quiet"
                      size="sm"
                      aria-pressed={following}
                      className="shrink-0"
                      onClick={async () => {
                        try {
                          await client.toggleFollow(original.penName as string);
                        } catch (error) {
                          fail(error);
                        }
                      }}
                    >
                      {following ? "Following" : "Follow"}
                    </Button>
                  ) : null}
                </div>
                <p className="font-mono text-meta text-ink-faint">
                  {`stitch ${index + 1} of ${total} · ${wordsLabel(words)} · ${when}`}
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
            {/* Gutter: seam segments and the knot for this stitch, hanging
                in the left margin (text/title/meta share the edge after it). */}
            <div className="relative w-14 shrink-0">
              <span
                aria-hidden="true"
                data-seam=""
                className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-rule-strong"
              />
              <span
                aria-hidden="true"
                data-seam-segment=""
                className={`absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-thread transition-opacity duration-slow ease-ink ${
                  seamLit ? "opacity-100" : "opacity-0"
                }`}
              />
              <button
                type="button"
                aria-label={`stitch ${index + 1} of ${total} by ${name}`}
                aria-expanded={isActive}
                data-knot={index}
                {...(isActive ? { "data-active": "true" } : {})}
                className="group absolute -top-2 left-1/2 z-20 flex size-11 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none"
                onClick={() => togglePin(index)}
              >
                <span
                  aria-hidden="true"
                  className={`size-2.5 rounded-full transition-colors duration-slow ease-ink group-focus-visible:outline-1 group-focus-visible:outline-ink group-focus-visible:outline-offset-2 ${
                    seamLit ? "bg-thread" : "bg-rule-strong"
                  }`}
                />
              </button>
              <span
                aria-hidden="true"
                data-stitch-number=""
                className={`absolute top-3.5 left-1/2 ml-3 -translate-y-1/2 font-mono text-micro text-ink-faint transition-opacity duration-slow ease-ink ${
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
        <div aria-hidden="true" data-seam-ending={thread.knottedAt !== null ? "knotted" : "open"} className="relative h-8 w-14">
          {thread.knottedAt !== null ? (
            <>
              <span className="absolute top-0 left-1/2 h-3 w-px -translate-x-1/2 bg-rule-strong" />
              <span className="absolute top-3 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-ink" />
            </>
          ) : (
            <>
              <span className="absolute top-0 left-1/2 h-2 w-px -translate-x-1/2 border-l border-dashed border-rule-strong opacity-70" />
              <span className="absolute top-2.5 left-1/2 h-2 w-px -translate-x-1/2 border-l border-dashed border-rule-strong opacity-40" />
              <span className="absolute top-5 left-1/2 h-2 w-px -translate-x-1/2 border-l border-dashed border-rule-strong opacity-20" />
            </>
          )}
        </div>
      ) : null}

      {hiddenCount > 0 ? (
        <p className="mt-4 pl-14 font-mono text-meta text-ink-faint">
          {hiddenCount === 1 ? "1 stitch hidden" : `${hiddenCount} stitches hidden`}
        </p>
      ) : null}
    </div>
  );
}

