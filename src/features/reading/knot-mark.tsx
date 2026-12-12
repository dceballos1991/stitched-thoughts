"use client";

// The knots the seam ties at each stitch, drawn as small inline SVGs so the
// seam visibly passes UNDER them: every variant sits on an opaque paper
// ground (the stitch knot's paper halo ring, the closing knot's paper disc,
// the next knot's paper fill), never on alpha. Colours are classes only:
// `fill-current`/`stroke-current` take the colour the caller sets with a
// text-* class, and paper is the `paper` token utilities.
//
// "stitch" (~12px disc in a 20px box): a solid disc in currentColor with a
// thin paper spiral wound inside it, like thread coiled into a French knot,
// ringed by a 2px paper halo. The caller reveals it with `revealed`, which
// recolours it to the thread and scales it 1 -> 1.15.
// "closing": a tiny tied bow — two stroked elliptical loops and a centre
// dot — ending a knotted thread.
// "next": the composer's hollow ring, paper-filled inside a paper halo.

import { cx } from "@/ui";

export type KnotVariant = "stitch" | "closing" | "next";

/** The coil inside a stitch knot: an Archimedean spiral of 1.25 turns. */
const SPIRAL_PATH = ((): string => {
  const centre = 16;
  const turns = 1.25;
  const steps = 46;
  const points: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const angle = ((-90 + 360 * turns * t) * Math.PI) / 180;
    const radius = 7.2 + (1.1 - 7.2) * t;
    const x = (centre + radius * Math.cos(angle)).toFixed(2);
    const y = (centre + radius * Math.sin(angle)).toFixed(2);
    points.push(`${i === 0 ? "M" : "L"} ${x} ${y}`);
  }
  return points.join(" ");
})();

function StitchKnot({ revealed, className }: { revealed: boolean; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-knot-mark="stitch"
      viewBox="0 0 32 32"
      className={cx(
        "block size-5 shrink-0 transition duration-calm ease-ink",
        revealed ? "scale-115 text-thread" : "text-rule-strong",
        className,
      )}
    >
      <circle cx="16" cy="16" r="11.2" fill="none" className="stroke-paper" strokeWidth="3.2" />
      <circle cx="16" cy="16" r="9.6" className="fill-current" />
      <path
        d={SPIRAL_PATH}
        fill="none"
        className="stroke-paper"
        strokeWidth="1.44"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClosingKnot({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-knot-mark="closing"
      viewBox="0 0 32 20"
      className={cx("block w-5 shrink-0 text-ink", className)}
    >
      <circle cx="16" cy="10" r="7.5" className="fill-paper" />
      <ellipse
        cx="9.8"
        cy="10"
        rx="6.2"
        ry="4.6"
        fill="none"
        className="stroke-current"
        strokeWidth="2.2"
        transform="rotate(-28 9.8 10)"
      />
      <ellipse
        cx="22.2"
        cy="10"
        rx="6.2"
        ry="4.6"
        fill="none"
        className="stroke-current"
        strokeWidth="2.2"
        transform="rotate(28 22.2 10)"
      />
      <circle cx="16" cy="10" r="2.6" className="fill-current" />
    </svg>
  );
}

function NextKnot({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-knot-mark="next"
      viewBox="0 0 24 24"
      className={cx("block size-3 shrink-0 text-rule-strong", className)}
    >
      <circle cx="12" cy="12" r="10" fill="none" className="stroke-paper" strokeWidth="2.5" />
      <circle cx="12" cy="12" r="8.4" className="fill-paper stroke-current" strokeWidth="2.4" />
    </svg>
  );
}

export function KnotMark({
  variant = "stitch",
  revealed = false,
  className,
}: {
  variant?: KnotVariant;
  revealed?: boolean;
  className?: string;
}) {
  if (variant === "closing") {
    return <ClosingKnot className={className} />;
  }
  if (variant === "next") {
    return <NextKnot className={className} />;
  }
  return <StitchKnot revealed={revealed} className={className} />;
}
