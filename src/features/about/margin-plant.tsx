"use client";

// A small tuft of brush plants for the about letter's margins,
// drawn by the word garden's own renderer (drawPlant) at rest:
// long-grown plants (bornAt 0), painted once, with no animation
// loop. Three companions grow from one word at three occurrences,
// as repeated planting does in the garden, so the tuft reads as
// the garden's border does — layered ink, not a single stem.
// Decorative only — the canvas is aria-hidden and the letter
// reads without it. Colours come from the page tokens via the
// garden palette reader, so the tuft follows light and dark.

import { useEffect, useRef, type ReactNode } from "react";
import { drawPlant } from "@/features/garden/draw";
import { readGardenPalette } from "@/features/garden/palette";
import {
  seedFromString,
  type BorderSpeciesName,
  type Plant,
  type PlantKind,
} from "@/features/garden/plants";
import { cx } from "@/ui";

export type MarginPlantProps = {
  kind: PlantKind;
  /** stable seed: the same tuft every visit */
  seedText: string;
  /** the word the tuft grew from, for species variety (garden rules) */
  word?: string;
  /** border species in garden vocabulary; broad forms read at this size */
  species?: BorderSpeciesName;
  /** which margin edge the tuft hugs: the text edge of its canvas */
  side?: "left" | "right";
  /** wrapped-line anchor; smaller canvases pass a smaller line */
  line?: number;
  tier?: number;
  className?: string;
};

export function MarginPlant({
  kind,
  seedText,
  word,
  species,
  side = "left",
  line = 3,
  tier = 1.5,
  className,
}: MarginPlantProps): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const draw = (): void => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return;
      }
      const unit = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(rect.width * unit);
      const h = Math.round(rect.height * unit);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d");
      if (ctx === null) {
        return;
      }
      ctx.clearRect(0, 0, w, h);
      const palette = readGardenPalette();
      const geom = {
        w,
        h,
        textLeft: side === "left" ? w * 0.94 : 0,
        textRight: side === "left" ? w : w * 0.06,
        textTop: 0,
        lh: 30 * unit,
        unit,
      };
      const baseSeed = seedFromString(seedText);
      const tuft: Plant[] = [
        {
          id: `about-plant-${seedText}-0`,
          kind,
          side,
          line,
          frac: 0.55,
          fracX: 0.12,
          tier,
          seed: baseSeed,
          accent: false,
          bornAt: 0,
          openedAt: 0,
          word,
          species,
          occurrence: 0,
        },
        {
          id: `about-plant-${seedText}-1`,
          kind,
          side,
          line,
          frac: 0.68,
          fracX: 0.38,
          tier: tier * 0.78,
          seed: baseSeed + 101,
          accent: false,
          bornAt: 0,
          openedAt: 0,
          word,
          species,
          occurrence: 1,
        },
        {
          id: `about-plant-${seedText}-2`,
          kind,
          side,
          line,
          frac: 0.42,
          fracX: 0.62,
          tier: tier * 0.6,
          seed: baseSeed + 202,
          accent: false,
          bornAt: 0,
          openedAt: 0,
          word,
          species,
          occurrence: 2,
        },
      ];
      for (const plant of tuft) {
        drawPlant(ctx, palette, plant, geom, Date.now(), true);
      }
    };
    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [kind, line, seedText, side, species, tier, word]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cx("h-full w-full", className)}
    />
  );
}
