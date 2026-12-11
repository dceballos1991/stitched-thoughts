"use client";

// The reveal: one flowing text column, a seam in the left gutter, a knot at
// the start of each stitch. Hovering the thread colours the seam; hovering,
// focusing or tapping a stitch washes it and opens its note beside the knot.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countWords, threadColors } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import type { StitchedClient } from "@/data/client";
import { Button, Popover, PopoverContent, useToast } from "@/ui";
import { ago, wordsLabel, type DisplayStitch } from "./format";

const POEM_FORMS = new Set(["poem", "lyric"]);

function bylineName(stitch: Thread["stitches"][number]): string {
  if (stitch.isMine) {
    return "you";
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
  const toast = useToast();

  const colors = useMemo(() => threadColors(thread), [thread]);
  const total = thread.stitches.length;
  const preLine = POEM_FORMS.has(thread.form);

  const settle = useCallback(() => {
    setActive(null);
    setPinned(null);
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

  return (
    <div
      ref={containerRef}
      className="pt-2"
      data-thread-body=""
      onMouseEnter={() => setThreadHovered(true)}
      onMouseLeave={() => {
        setThreadHovered(false);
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
      {stitches.map(({ stitch, index }) => {
        const original = thread.stitches[index] ?? stitch;
        const color = colors.get(stitch.hand) ?? 1;
        const isActive = active === index;
        const isDimmed = active !== null && !isActive;
        const seamLit = threadHovered || isActive;
        const name = bylineName(original);
        const words = countWords(original.text);
        const when = ago(original.createdAt, now).short;
        const following =
          me !== null &&
          original.signature === "named" &&
          original.penName !== null &&
          me.following.includes(original.penName);
        const canAct = me !== null && !original.isMine;

        const fail = () => {
          toast("Something went wrong. Try again.");
        };

        return (
          <article
            key={stitch.id}
            data-thread={color}
            data-stitch-index={index}
            {...(isActive ? { "data-active": "true" } : {})}
            {...(isDimmed ? { "data-dimmed": "true" } : {})}
            className={`relative flex transition-opacity duration-slow ease-ink ${isDimmed ? "opacity-40" : ""}`}
            onMouseEnter={() => reveal(index)}
            onFocus={() => reveal(index)}
          >
            {/* Gutter: seam segments and the knot for this stitch. */}
            <div className="relative w-14 shrink-0 sm:w-20">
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
                className="absolute -top-2 left-1/2 z-20 flex size-11 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full"
                onClick={() => togglePin(index)}
              >
                <span
                  aria-hidden="true"
                  className={`size-2.5 rounded-full transition-colors duration-slow ease-ink ${
                    seamLit ? "bg-thread" : "bg-rule-strong"
                  }`}
                />
              </button>
              <span
                aria-hidden="true"
                data-stitch-number=""
                className={`absolute top-3.5 left-1/2 ml-3 -translate-y-1/2 font-mono text-micro text-ink-faint transition-opacity duration-slow ease-ink ${
                  seamLit ? "opacity-100" : "opacity-0"
                }`}
              >
                {index + 1}
              </span>

              <Popover
                open={isActive}
                onOpenChange={(open) => {
                  if (!open) {
                    settle();
                  }
                }}
              >
                <PopoverContent
                  inline
                  initialFocus="none"
                  className="absolute top-0 left-full z-30 ml-2"
                  aria-label={`stitch ${index + 1} of ${total} by ${name}`}
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-3">
                      {original.isMine ? (
                        <span className="font-mono text-ui text-ink-soft">you</span>
                      ) : original.signature === "named" && original.penName !== null ? (
                        <span className="font-mono text-ui text-thread">{original.penName}</span>
                      ) : (
                        <span className="font-mono text-ui text-ink-soft">Anonymous</span>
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
                            } catch {
                              fail();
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
                              toast("Reported. Thank you.");
                              settle();
                            } catch {
                              fail();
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
                              toast("Blocked. You won't see this hand.");
                              settle();
                            } catch {
                              fail();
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
            </div>

            {/* The stitch itself, flowing as one text with the others. */}
            <div className={`min-w-0 flex-1 ${index > 0 ? "mt-2" : ""}`}>
              <div
                data-stitch-text=""
                className={`-mx-2 rounded-xs px-2 transition-colors duration-slow ease-ink ${
                  isActive ? "bg-thread/10" : "bg-transparent"
                }`}
              >
                <p
                  className={`font-serif text-piece text-ink ${preLine ? "whitespace-pre-line" : ""}`}
                >
                  {stitch.text}
                </p>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
