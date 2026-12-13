"use client";

// Dev-only specimen sheet for the planted border: single words at
// phone and desktop sizes, three sentences grown as borders, and one
// flower opening in six steps. The word is the seed; species names
// sit quietly under each word so the mapping can be judged. The list
// carries one of each arrival: light the herb, window and everything
// the umbels, thunderstorm and grandmother the seed heads.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Button, Text } from "@/ui";
import {
  DEFAULT_LOOK_ID,
  drawBorderPlant,
  type GardenLookId,
  type GardenPalette,
} from "./draw";
import { readGardenPalette } from "./palette";
import {
  borderForSentence,
  growBorderPlant,
  type BorderSpecies,
  type GrownBorderPlant,
} from "./grow/p8-border";

const SPECIMEN_WORDS = [
  "rain", "ok", "thunderstorm", "a", "quietly", "glove", "ferry", "remember",
  "light", "x", "harbour", "everything", "moss", "why", "grandmother", "tide",
  "so", "unfinished", "kettle", "i", "lanterns", "salt", "beginning", "?", "window", "chair",
];

const FORCED_SHAPES: Array<{ word: string; species: BorderSpecies }> = [
  { word: "poppy", species: "fern" },
  { word: "ask", species: "clover" },
  { word: "strawberry", species: "oats" },
  { word: "underground", species: "clock" },
  { word: "beginning", species: "vine" },
  { word: "kettle", species: "bush" },
];

const SENTENCES = [
  "the ferry light stayed on long after the gulls came in.",
  "i can't write today. i'll write anyway.",
  "grandmother annotated her tide tables in pencil.",
];

const GROWTH_STEPS: Array<{ growth: number; open: number; label: string }> = [
  { growth: 0.14, open: 0, label: "planted" },
  { growth: 0.38, open: 0, label: "stem rising" },
  { growth: 0.62, open: 0.15, label: "leaves out" },
  { growth: 0.84, open: 0.5, label: "bud loosening" },
  { growth: 1, open: 0.8, label: "opening" },
  { growth: 1, open: 1, label: "open" },
];

function usePaletteDraw(draw: (ctx: CanvasRenderingContext2D, palette: GardenPalette, w: number, h: number) => void) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) return;
    const render = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext("2d");
      if (ctx === null) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      draw(ctx, readGardenPalette(), rect.width, rect.height);
    };
    render();
    const frame = requestAnimationFrame(render);
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const onTheme = () => render();
    dark.addEventListener("change", onTheme);
    return () => {
      cancelAnimationFrame(frame);
      dark.removeEventListener("change", onTheme);
    };
  }, [draw]);
  return ref;
}

function PlantCanvas({
  grown,
  growth = 1,
  open = 1,
  className,
  label,
  look,
}: {
  grown: GrownBorderPlant;
  growth?: number;
  open?: number;
  className: string;
  label: string;
  look: GardenLookId;
}) {
  const ref = usePaletteDraw((ctx, palette, w, h) => {
    const unitPx = h / 1.55;
    drawBorderPlant(ctx, palette, grown, {
      x: w / 2,
      y: h - 7,
      unitPx,
      growth,
      open,
      look,
    });
  });
  return <canvas ref={ref} className={className} aria-label={label} role="img" />;
}

function SentenceBorder({ text, look }: { text: string; look: GardenLookId }) {
  const ref = usePaletteDraw((ctx, palette, w, h) => {
    const slots = borderForSentence(text);
    const last = slots[slots.length - 1];
    if (last === undefined) return;
    const totalUnits = last.x + last.plant.width / 2 + 0.3;
    const unitPx = Math.min(w / totalUnits, h / 1.42);
    const groundY = h - 16;
    // a quiet ground rule under the border
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(8, groundY + 2);
    ctx.lineTo(w - 8, groundY + 2);
    ctx.stroke();
    ctx.restore();
    const ordered = [...slots].sort((a, b) => a.depth - b.depth);
    for (const slot of ordered) {
      const layerScale = 1 + slot.depth * 0.07;
      drawBorderPlant(ctx, palette, slot.plant, {
        x: slot.x * unitPx + 8,
        y: groundY + slot.depth * unitPx * 0.09,
        unitPx: unitPx * layerScale,
        look,
      });
    }
  });
  return <canvas ref={ref} className="h-44 w-full" aria-label={`border grown from the sentence: ${text}`} role="img" />;
}

const LOOK_NOTES: Record<GardenLookId, string> = {
  a: "look a. crisp stems, a whisper of dry brush, soft leaves with a drawn vein.",
  b: "look b. full sumi. harder taper, unbroken stems, darker leaves, no ground wash.",
};

/** The look lives in the address bar (?look=a|b) so shots can pin it. */
function subscribeLook(onStoreChange: () => void): () => void {
  window.addEventListener("popstate", onStoreChange);
  return () => window.removeEventListener("popstate", onStoreChange);
}
function lookSnapshot(): GardenLookId {
  const param = new URLSearchParams(window.location.search).get("look");
  return param === "a" || param === "b" ? param : DEFAULT_LOOK_ID;
}

export function GardenSpecimens() {
  const growthPlant = growBorderPlant("later?");
  const look = useSyncExternalStore(subscribeLook, lookSnapshot, () => DEFAULT_LOOK_ID);
  const pickLook = (next: GardenLookId) => {
    const url = new URL(window.location.href);
    url.searchParams.set("look", next);
    window.history.replaceState(null, "", url.toString());
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  return (
    <div className="relative left-1/2 flex w-screen max-w-6xl -translate-x-1/2 flex-col gap-12 px-3 sm:px-6">
      <div className="flex flex-col gap-3">
        <Text as="h1" variant="title">
          specimens.
        </Text>
        <p className="font-serif text-piece italic text-ink-soft">
          one word, one plant. the word is the seed.
        </p>
        <Text variant="meta" className="text-ink-faint">
          tall at the back, low at the front, in groups. a repeated word keeps its species and varies.
        </Text>
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={look === "a"}
            onClick={() => pickLook("a")}
          >
            look a. crisp stem.
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={look === "b"}
            onClick={() => pickLook("b")}
          >
            look b. full sumi.
          </Button>
          <Text variant="meta" className="text-ink-faint">
            {LOOK_NOTES[look]}
          </Text>
        </div>
      </div>

      <section aria-label="single words" className="flex flex-col gap-6">
        <Text as="h2" variant="meta" className="text-ink-faint">
          single words, small and large.
        </Text>
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 md:grid-cols-3 xl:grid-cols-4">
          {SPECIMEN_WORDS.map((word) => {
            const grown = growBorderPlant(word);
            return (
              <div key={word} className="flex flex-col gap-2">
                <div className="flex items-end gap-2">
                  <PlantCanvas
                    grown={grown}
                    className="h-36 min-w-0 flex-1"
                    label={`${word}, grown large, a ${grown.species}`}
                    look={look}
                  />
                  <PlantCanvas
                    grown={grown}
                    className="h-16 w-16 shrink-0"
                    label={`${word}, grown small, a ${grown.species}`}
                    look={look}
                  />
                </div>
                <div className="flex flex-col">
                  <span className="font-serif text-piece text-ink">{word}</span>
                  <span className="font-mono text-meta text-ink-faint">{grown.species}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="new shapes" className="flex flex-col gap-6">
        <Text as="h2" variant="meta" className="text-ink-faint">
          new shapes, forced. fern, clover, oats, a dandelion clock, a flowering vine, a berry shrub.
        </Text>
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 md:grid-cols-3">
          {FORCED_SHAPES.map(({ word, species }) => {
            const grown = growBorderPlant(word, { forceSpecies: species });
            return (
              <div key={`${word}-${species}`} className="flex flex-col gap-2">
                <div className="flex items-end gap-2">
                  <PlantCanvas
                    grown={grown}
                    className="h-36 min-w-0 flex-1"
                    label={`${word}, grown large, a ${grown.species}`}
                    look={look}
                  />
                  <PlantCanvas
                    grown={grown}
                    className="h-16 w-16 shrink-0"
                    label={`${word}, grown small, a ${grown.species}`}
                    look={look}
                  />
                </div>
                <div className="flex flex-col">
                  <span className="font-serif text-piece text-ink">{word}</span>
                  <span className="font-mono text-meta text-ink-faint">{grown.species}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="sentences as borders" className="flex flex-col gap-8">
        <Text as="h2" variant="meta" className="text-ink-faint">
          sentences, planted as borders.
        </Text>
        {SENTENCES.map((sentence) => (
          <div key={sentence} className="flex flex-col gap-3">
            <p className="font-serif text-piece italic text-ink-soft">“{sentence}”</p>
            <div className="rounded-xs border border-rule bg-paper-raised px-4 pb-2 pt-4 shadow-sheet">
              <SentenceBorder text={sentence} look={look} />
            </div>
          </div>
        ))}
      </section>

      <section aria-label="growth strip" className="flex flex-col gap-6">
        <Text as="h2" variant="meta" className="text-ink-faint">
          one plant, growing: “later?”
        </Text>
        <div className="grid grid-cols-3 gap-x-4 gap-y-6 md:grid-cols-6">
          {GROWTH_STEPS.map((step, index) => (
            <div key={step.label} className="flex flex-col gap-2">
              <div className="rounded-xs border border-rule bg-paper-raised px-2 pt-3 shadow-sheet">
                <PlantCanvas
                  grown={growthPlant}
                  growth={step.growth}
                  open={step.open}
                  className="h-36 w-full"
                  label={`later? at step ${index + 1}, ${step.label}`}
                  look={look}
                />
              </div>
              <p className="font-mono text-meta text-ink-faint">
                {index + 1}. {step.label}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
