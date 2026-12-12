"use client";

// Hand mark kit: the pad ritual and the baked ink rendering, with a
// gallery of synthetic marks drawn through the same stroke engine the
// pad uses (fast scrawl, slow careful name, held-still pool, starved tail).

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import type { HandMark } from "@/domain/types";
import { Button, Separator, SoundProvider, Text } from "@/ui";
import { HandMarkDialog, HandMarkPad, HandMarkView, type HandMarkDraft } from "@/features/hand";
import { buildHandMark, type CapturedPoint } from "@/features/hand/stroke";

type XY = { x: number; y: number };

/** Catmull-Rom through control points, sampled evenly, timestamps at dtMs. */
function sampleStroke(control: XY[], step: number, dtMs: number, t0: number): CapturedPoint[] {
  if (control.length < 2) return control.map((p) => ({ x: p.x, y: p.y, t: t0 }));
  const pts: XY[] = [control[0]];
  const tension = 0.5;
  for (let i = 0; i < control.length - 1; i++) {
    const p0 = control[Math.max(0, i - 1)];
    const p1 = control[i];
    const p2 = control[i + 1];
    const p3 = control[Math.min(control.length - 1, i + 2)];
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(1, Math.round(segLen / step));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      pts.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * tension * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * tension * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * tension * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * tension * t3),
      });
    }
  }
  return pts.map((p, i) => ({ x: p.x, y: p.y, t: t0 + i * dtMs }));
}

function timed(points: XY[], dtMs: number, t0: number): CapturedPoint[] {
  return points.map((p, i) => ({ x: p.x, y: p.y, t: t0 + i * dtMs }));
}

const fastScrawl = buildHandMark(
  [
    timed(
      Array.from({ length: 38 }, (_, i) => ({
        x: 12 + i * 5,
        y: 34 + (i % 4 === 0 ? -10 : i % 4 === 2 ? 9 : i % 3 === 0 ? 4 : -4),
      })),
      7,
      0,
    ),
    timed(
      Array.from({ length: 20 }, (_, i) => ({ x: 30 + i * 6, y: 52 + Math.sin(i * 1.4) * 5 })),
      6,
      400,
    ),
  ],
  { startLoads: [1, 1] },
);

const slowName = buildHandMark([
  sampleStroke(
    [
      { x: 16, y: 46 },
      { x: 22, y: 24 },
      { x: 30, y: 44 },
      { x: 38, y: 23 },
      { x: 46, y: 44 },
      { x: 56, y: 30 },
      { x: 66, y: 42 },
    ],
    2.2,
    70,
    0,
  ),
  sampleStroke(
    [
      { x: 84, y: 26 },
      { x: 95, y: 22 },
      { x: 99, y: 34 },
      { x: 94, y: 47 },
      { x: 82, y: 47 },
      { x: 79, y: 34 },
      { x: 86, y: 27 },
    ],
    2.2,
    70,
    2200,
  ),
  sampleStroke(
    [
      { x: 110, y: 18 },
      { x: 113, y: 34 },
      { x: 111, y: 48 },
      { x: 120, y: 50 },
    ],
    2.2,
    70,
    4400,
  ),
  timed(
    [
      { x: 100, y: 29 },
      { x: 126, y: 27 },
    ],
    300,
    5000,
  ),
  sampleStroke(
    [
      { x: 136, y: 16 },
      { x: 139, y: 34 },
      { x: 138, y: 48 },
      { x: 150, y: 30 },
      { x: 160, y: 34 },
      { x: 162, y: 48 },
      { x: 174, y: 44 },
    ],
    2.2,
    70,
    5600,
  ),
  sampleStroke(
    [
      { x: 14, y: 60 },
      { x: 90, y: 63 },
      { x: 168, y: 58 },
      { x: 186, y: 52 },
    ],
    3,
    60,
    9000,
  ),
]);

const poolMark = buildHandMark([
  [
    ...sampleStroke(
      [
        { x: 14, y: 44 },
        { x: 44, y: 26 },
        { x: 74, y: 40 },
        { x: 100, y: 35 },
      ],
      2.6,
      60,
      0,
    ),
    ...Array.from({ length: 20 }, (_, i) => ({
      x: 100 + (i % 2 === 0 ? 0.15 : -0.12),
      y: 35 + (i % 3 === 0 ? 0.12 : -0.08),
      t: 1500 + i * 95,
    })),
    ...sampleStroke(
      [
        { x: 104, y: 36 },
        { x: 134, y: 24 },
        { x: 164, y: 42 },
        { x: 188, y: 32 },
      ],
      2.6,
      60,
      3450,
    ),
  ],
]);

const starvedLong = buildHandMark(
  [
    timed(
      Array.from({ length: 58 }, (_, i) => ({ x: 8 + i * 3.2, y: 35 + Math.sin(i * 0.55) * 9 })),
      6,
      0,
    ),
  ],
  { startLoad: 0.5 },
);

const gallery: Array<{ label: string; note: string; penName: string; draft: HandMarkDraft }> = [
  { label: "fast scrawl", note: "thin, quick, already starving at the tail", penName: "ferry", draft: fastScrawl },
  { label: "slow careful name", note: "wide where the hand lingered, a pool in the t stem", penName: "moth light", draft: slowName },
  { label: "held still", note: "ink pools where the hand hesitated, capped and feathered", penName: "inkwell", draft: poolMark },
  { label: "one long stroke", note: "starts dark, breaks to flying white as the nib dries", penName: "last train", draft: starvedLong },
];

function toMark(draft: HandMarkDraft, id: string): HandMark {
  return { id, createdAt: "2026-12-11T12:00:00Z", ...draft };
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Text as="h2" variant="title">
          {title}
        </Text>
        <Text variant="meta">{note}</Text>
      </div>
      {children}
    </section>
  );
}

function GalleryCard({ label, note, penName, draft }: { label: string; note: string; penName: string; draft: HandMarkDraft }) {
  const mark = useMemo(() => toMark(draft, `kit-${penName}`), [draft, penName]);
  return (
    <div className="flex flex-col gap-4 rounded-xs border border-rule bg-paper-raised bg-texture-paper p-5">
      <div className="flex flex-col gap-1">
        <Text variant="micro">{label}</Text>
        <Text variant="meta" className="text-ink-faint">
          {note}
        </Text>
      </div>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <Text variant="meta">profile</Text>
          <HandMarkView mark={mark} penName={penName} size="profile" />
        </div>
        <div className="flex flex-wrap items-end gap-8">
          <div className="flex flex-col gap-1">
            <Text variant="meta">note</Text>
            <HandMarkView mark={mark} penName={penName} size="note" />
          </div>
          <div className="flex flex-col gap-1">
            <Text variant="meta">colophon</Text>
            <HandMarkView mark={mark} penName={penName} size="colophon" />
          </div>
        </div>
      </div>
    </div>
  );
}

function PadDemo() {
  const [saved, setSaved] = useState<HandMark | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <HandMarkPad
        onSave={(mark) => {
          setSaved(toMark(mark, "kit-saved"));
        }}
        onCancel={() => setSaved(null)}
        penName="moth light"
      />
      <div className="flex flex-col gap-2">
        <Text variant="meta">kept, at profile size</Text>
        {saved ? (
          <HandMarkView mark={saved} penName="moth light" size="profile" replay />
        ) : (
          <Text variant="meta" className="text-ink-faint">
            draw above, then keep. the kept mark replays here.
          </Text>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Button variant="secondary" size="sm" onClick={() => setDialogOpen(true)}>
          open your hand mark
        </Button>
        <Text variant="meta">the dialog the app uses after a first named stitch</Text>
      </div>
      <HandMarkDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}

export default function HandKitPage() {
  return (
    <SoundProvider>
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-12 px-6 py-16">
        <Link
          href="/kit"
          className="inline-flex min-h-11 items-center font-mono text-meta text-ink-soft decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink hover:underline"
        >
          ← design system
        </Link>
        <header className="flex flex-col gap-3">
          <Text variant="micro">Design system · hand marks</Text>
          <Text as="h1" variant="display">
            The hand mark pad
          </Text>
          <Text variant="ui" className="max-w-column text-ink-soft">
            Draw with touch or mouse. Slow is wide and dark, fast thins to flying white, holding still pools
            the ink. Dip the nib to reload. Kept marks bake one fixed-seed filter and render as warm black ink
            at every size.
          </Text>
        </header>

        <Separator />

        <Section title="The pad" note="Dip first, draw, keep. Six strokes and eight seconds at most.">
          <PadDemo />
          <Text variant="meta" className="text-ink-faint">
            preview under the pad is the mark at colophon size, filter and all.
          </Text>
        </Section>

        <Separator />

        <Section title="Gallery" note="Synthetic point paths through the same stroke engine, rendered at profile, note and colophon sizes.">
          <div className="grid gap-5 lg:grid-cols-2">
            {gallery.map((item) => (
              <GalleryCard key={item.penName} {...item} />
            ))}
          </div>
        </Section>

        <Separator />

        <Section title="Draw-on replay" note="900 ms, stroke by stroke. Reduced motion fades instead.">
          <div className="flex flex-col gap-2 rounded-xs border border-rule bg-paper-raised bg-texture-paper p-5">
            <Text variant="micro">moth light · profile</Text>
            <HandMarkView mark={toMark(slowName, "kit-replay")} penName="moth light" size="profile" replay />
          </div>
        </Section>
      </main>
    </SoundProvider>
  );
}
