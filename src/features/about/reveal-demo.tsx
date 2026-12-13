"use client";

// The reveal, kept small (CONCEPT Q7): one flowing text, a seam down
// the left margin, a knot at each stitch. Hovering, focusing or
// tapping a knot lifts that stitch out of the whole in its thread
// colour and settles the others quieter; its note names the hand,
// the stitch number and the word count. Tap the lit knot again (or
// another) to move on. Reduced motion: same states, no settling.

import { useMemo, useRef, useState, type ReactNode } from "react";
import { countWords, threadColors } from "@/domain/rules";
import { cx, Text } from "@/ui";
import { KnotMark } from "@/features/reading/knot-mark";
import { HandMarkView } from "@/features/hand";
import { REVEAL_THREAD } from "./demo-data";

function byline(index: number): string {
  const stitch = REVEAL_THREAD.stitches[index];
  if (stitch === undefined) return "anonymous";
  return stitch.signature === "named" && stitch.penName !== null ? stitch.penName : "anonymous";
}

export function RevealDemo(): ReactNode {
  const total = REVEAL_THREAD.stitches.length;
  const colors = useMemo(() => threadColors(REVEAL_THREAD), []);
  // One stitch stands lifted at rest, so the piece shows itself
  // before any tap; tapping moves the lift, tapping again settles it.
  // A mouse click lands a breath after its hover lifted the stitch,
  // so a click that soon after entering only holds the lift; a later
  // tap on the lit knot settles it back.
  const [active, setActive] = useState<number | null>(1);
  const lastEnterRef = useRef<{ index: number; at: number }>({ index: -1, at: 0 });

  return (
    <div data-about-reveal="" className="relative">
      {/* The seam: one hairline through every knot centre. */}
      <span aria-hidden="true" className="absolute bottom-6 left-5 top-2 w-px bg-rule-strong" />
      <span aria-hidden="true" className="absolute bottom-1 left-5 top-auto h-5 border-l border-dashed border-rule-strong" />
      <div className="flex flex-col">
        {REVEAL_THREAD.stitches.map((stitch, index) => {
          const color = colors.get(stitch.hand) ?? 1;
          const isActive = active === index;
          const dimmed = active !== null && !isActive;
          const name = byline(index);
          return (
            <div key={stitch.id} className="relative py-1">
              <button
                type="button"
                aria-pressed={isActive}
                aria-label={`stitch ${index + 1} of ${total}, by ${name}. ${isActive ? "hide its note" : "lift this stitch out"}`}
                className="absolute left-0 top-1 grid min-h-11 w-10 touch-manipulation place-items-center focus-visible:-outline-offset-2"
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse" || event.pointerType === "pen") {
                    lastEnterRef.current = { index, at: Date.now() };
                    setActive(index);
                  }
                }}
                onClick={() => {
                  const heldByHover =
                    lastEnterRef.current.index === index && Date.now() - lastEnterRef.current.at < 500;
                  setActive((current) =>
                    heldByHover ? index : current === index ? null : index,
                  );
                }}
              >
                <span data-thread={color} className="grid place-items-center">
                  <KnotMark revealed={isActive} />
                </span>
              </button>
              <div
                data-thread={color}
                className={cx(
                  "rounded-xs px-1 py-1 transition duration-calm ease-ink",
                  isActive ? "ml-11 bg-thread-wash" : "ml-12",
                )}
              >
                <p
                  className={cx(
                    "font-serif text-piece text-ink transition-colors duration-calm ease-ink",
                    dimmed ? "text-ink-soft" : undefined,
                  )}
                >
                  {stitch.text}
                </p>
                {isActive ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {stitch.signature === "named" && stitch.handMark ? (
                      <HandMarkView mark={stitch.handMark} penName={stitch.penName ?? ""} size="note" className="w-8 shrink-0" />
                    ) : null}
                    <Text variant="meta" className="text-ink-soft">
                      {`${name} · stitch ${index + 1} of ${total} · ${countWords(stitch.text)} words`}
                    </Text>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
