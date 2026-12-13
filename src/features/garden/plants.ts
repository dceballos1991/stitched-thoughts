// Word garden planting rules: pure decisions from what the writer typed.
// No React, no DOM — the garden component asks these which kind of ink a
// keystroke earns, then places it along the line. Tuned generous early
// (the first ten words already reward the writer) and over a long
// session (the cap below; placement overflows to the foot of the sheet).

export type PlantKind =
  | "grass"
  | "sprout"
  | "seedhead"
  | "bud"
  | "flower"
  | "stone"
  | "pebbles";

export type PlantSide = "left" | "right" | "bottom" | "ground";

export type Plant = {
  id: string;
  kind: PlantKind;
  side: PlantSide;
  /** wrapped line the plant anchors to (its base sits on this line) */
  line: number;
  /** 0..1 within that line's height */
  frac: number;
  /** 0 at the text edge, 1 at the sheet edge (along the bottom for side=bottom) */
  fracX: number;
  /** size multiplier, roughly 0.8..1.35 */
  tier: number;
  /** jitter seed so a plant redraws identically every frame */
  seed: number;
  /** the one restrained accent: a vermilion heart, never more than a few */
  accent: boolean;
  /** ms epoch planted; 0 means long grown (restored from storage) */
  bornAt: number;
  /** ms epoch the bud opened; null while still closed */
  openedAt: number | null;
  /** the word (with any trailing punctuation) that seeded this plant; the border grows from it */
  word?: string;
  /** border species the seeding word chose, fixed at planting (phone gutters remap at draw) */
  species?: BorderSpeciesName;
  /** how many times this word was planted before: same species, varied detail */
  occurrence?: number;
};

export type BorderSpeciesName =
  | "bush"
  | "reed"
  | "grass"
  | "creeper"
  | "tree"
  | "vine"
  | "flower"
  | "herb"
  | "umbel"
  | "seedhead";

/** Deterministic small PRNG (mulberry32): same seed, same plant, every visit. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFromString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export type PlantSpec = { kind: PlantKind; tier: number; accent: boolean };

/** A completed word: length decides. Long words earn seed heads; short ones mostly rest. */
export function plantForWord(wordLength: number, rand: () => number): PlantSpec | null {
  if (wordLength >= 8) {
    return rand() < 0.78
      ? { kind: "seedhead", tier: 1 + rand() * 0.3, accent: false }
      : { kind: "grass", tier: 1.05 + rand() * 0.25, accent: false };
  }
  if (wordLength >= 5) {
    return { kind: "grass", tier: 0.85 + rand() * 0.4, accent: false };
  }
  if (wordLength === 4) {
    return rand() < 0.65 ? { kind: "sprout", tier: 0.85 + rand() * 0.3, accent: false } : null;
  }
  if (wordLength === 3) {
    return rand() < 0.5 ? { kind: "sprout", tier: 0.85 + rand() * 0.3, accent: false } : null;
  }
  return null;
}

/** Punctuation blooms: stops plant buds that open in the pause after writing. */
export function plantForPunct(char: string, rand: () => number): PlantSpec | null {
  switch (char) {
    case ".":
    case "!":
      return { kind: "bud", tier: 0.9 + rand() * 0.35, accent: rand() < 0.12 };
    case "?":
      return { kind: "bud", tier: 1 + rand() * 0.3, accent: rand() < 0.25 };
    case "…":
      return { kind: "flower", tier: 1 + rand() * 0.25, accent: rand() < 0.3 };
    case ",":
    case ";":
    case ":":
      return rand() < 0.6 ? { kind: "sprout", tier: 0.8 + rand() * 0.3, accent: false } : null;
    case "—":
      return rand() < 0.5 ? { kind: "seedhead", tier: 0.9 + rand() * 0.25, accent: false } : null;
    default:
      return null;
  }
}

/** A line break plants a stem; a paragraph break plants something taller, sometimes a stone. */
export function plantForNewline(paragraph: boolean, rand: () => number): PlantSpec {
  if (paragraph) {
    if (rand() < 0.16) {
      return { kind: "stone", tier: 0.9 + rand() * 0.3, accent: false };
    }
    if (rand() < 0.6) {
      return { kind: "seedhead", tier: 1.1 + rand() * 0.3, accent: false };
    }
    return { kind: "grass", tier: 1.15 + rand() * 0.3, accent: false };
  }
  return { kind: "grass", tier: 0.9 + rand() * 0.35, accent: false };
}

/**
 * Phone gutters use the full vocabulary at small scale: most grass
 * becomes a sprout, seed head, bud, or open flower, so grass stays the
 * minority. Accent (the vermilion heart) stays rare, rarer still on a
 * remapped bud. Wide sheets never call this.
 */
export function narrowKind(spec: PlantSpec, rand: () => number): PlantSpec {
  if (spec.kind === "grass") {
    const roll = rand();
    if (roll < 0.3) {
      return { kind: "sprout", tier: 0.95 + rand() * 0.35, accent: false };
    }
    if (roll < 0.54) {
      return { kind: "seedhead", tier: 0.95 + rand() * 0.35, accent: false };
    }
    if (roll < 0.74) {
      return { kind: "bud", tier: 0.95 + rand() * 0.35, accent: rand() < 0.08 };
    }
    if (roll < 0.9) {
      return { kind: "flower", tier: 0.95 + rand() * 0.35, accent: rand() < 0.12 };
    }
    return spec;
  }
  if (spec.kind === "sprout") {
    const roll = rand();
    if (roll < 0.16) {
      return { kind: "flower", tier: 0.95 + rand() * 0.35, accent: rand() < 0.12 };
    }
    if (roll < 0.28) {
      return { kind: "bud", tier: 0.95 + rand() * 0.35, accent: rand() < 0.08 };
    }
    return spec;
  }
  return spec;
}

/**
 * Phone margin rhythm: lines fall in blocks of six with one cluster of
 * two or three open lines and at least three breathing lines. Margin
 * growth is offered only on open lines, so gutters never read as one
 * plant per line. The block seed keeps each cluster's place irregular.
 */
export function narrowMarginOpen(line: number): boolean {
  const safe = Math.max(0, Math.floor(line));
  const block = Math.floor(safe / 6);
  const rand = mulberry32(((block + 1) * 2654435761) >>> 0);
  const start = 1 + Math.floor(rand() * 3);
  const len = Math.min(2 + Math.floor(rand() * 2), 6 - start);
  const offset = safe - block * 6;
  return offset >= start && offset < start + len;
}

/**
 * The side a phone gutter cluster grows on in this block of six lines:
 * mostly alternating from block to block, with an irregular flip about
 * a third of the time so clusters do not march left-right-left in step.
 */
export function narrowClusterSide(line: number): "left" | "right" {
  const safe = Math.max(0, Math.floor(line));
  const block = Math.floor(safe / 6);
  const rand = mulberry32(((block + 1) * 2654435761) >>> 0);
  const flip = rand() < 0.3;
  const baseLeft = block % 2 === 0;
  return baseLeft !== flip ? "left" : "right";
}

/** A paragraph gap on a phone sheet: a low row of small growth, sometimes a stone. */
export function plantsForParagraphGap(rand: () => number): PlantSpec[] {
  const first: PlantKind = rand() < 0.7 ? "sprout" : "grass";
  const midRoll = rand();
  const mid: PlantKind =
    midRoll < 0.34 ? "stone" : midRoll < 0.62 ? "pebbles" : midRoll < 0.8 ? "sprout" : "grass";
  const lastRoll = rand();
  const last: PlantKind = lastRoll < 0.4 ? "seedhead" : lastRoll < 0.7 ? "sprout" : "grass";
  return [
    { kind: first, tier: 0.9 + rand() * 0.3, accent: false },
    { kind: mid, tier: 0.95 + rand() * 0.35, accent: false },
    { kind: last, tier: 0.95 + rand() * 0.35, accent: false },
  ];
}

/** Paste earns a small cluster, scaled by how much arrived. */
export function plantsForPaste(addedChars: number, rand: () => number): PlantSpec[] {
  const specs: PlantSpec[] = [
    { kind: "grass", tier: 0.95 + rand() * 0.3, accent: false },
    { kind: "sprout", tier: 0.9 + rand() * 0.2, accent: false },
  ];
  if (addedChars > 90) {
    specs.push({ kind: "seedhead", tier: 1 + rand() * 0.25, accent: false });
  }
  if (addedChars > 260) {
    specs.push({ kind: "pebbles", tier: 0.9 + rand() * 0.25, accent: false });
    specs.push({ kind: "bud", tier: 0.95 + rand() * 0.25, accent: rand() < 0.2 });
  }
  return specs;
}

/** Three quiet starters so a fresh sheet is never bare paper. */
export function starterPlants(now: number): Plant[] {
  return [
    {
      id: "starter-grass",
      kind: "grass",
      side: "ground",
      line: 0,
      frac: 0,
      fracX: 0.06,
      tier: 1.1,
      seed: seedFromString("garden-bottom-left"),
      accent: false,
      bornAt: now,
      openedAt: null,
      word: "quietly",
    },
    {
      id: "starter-stone",
      kind: "stone",
      side: "ground",
      line: 0,
      frac: 0,
      fracX: 0.93,
      tier: 1,
      seed: seedFromString("garden-bottom-right"),
      accent: false,
      bornAt: now + 240,
      openedAt: null,
    },
    {
      id: "starter-sprout",
      kind: "sprout",
      side: "left",
      line: 0,
      frac: 0.4,
      fracX: 0.95,
      tier: 1,
      seed: seedFromString("garden-first-sprout"),
      accent: false,
      bornAt: now + 480,
      openedAt: null,
      word: "rain",
    },
  ];
}

/** The most a garden keeps: past this, new planting rests until the sheet is cleared. */
export const GARDEN_MAX_PLANTS = 300;

/** The most the phone ground band holds before new growth settles in the margins. */
export const GARDEN_GROUND_MAX = 16;

/** Quiet first lines for a blank sheet, offered one at a time by the chip. */
export const FIRST_LINES: string[] = [
  "the light came back slowly this morning, and i stayed with it. ",
  "i have been carrying this sentence all week. ",
  "from the window, the fields were still holding yesterday's rain. ",
  "write it plainly first. the rest can settle later. ",
];

/** The next first line, walking the list. */
export function firstLineAt(index: number): string {
  const i = ((index % FIRST_LINES.length) + FIRST_LINES.length) % FIRST_LINES.length;
  return FIRST_LINES[i] as string;
}

/** A stored plant with light validation: anything malformed is dropped, never thrown. */
export function sanitizePlants(raw: unknown): Plant[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const kinds: PlantKind[] = ["grass", "sprout", "seedhead", "bud", "flower", "stone", "pebbles"];
  const sides: PlantSide[] = ["left", "right", "bottom", "ground"];
  const out: Plant[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== "object") {
      continue;
    }
    const value = entry as Record<string, unknown>;
    if (typeof value.id !== "string" || value.id === "") {
      continue;
    }
    if (!kinds.includes(value.kind as PlantKind) || !sides.includes(value.side as PlantSide)) {
      continue;
    }
    const num = (key: string, fallback: number): number =>
      typeof value[key] === "number" && Number.isFinite(value[key] as number) ? (value[key] as number) : fallback;
    const speciesNames: BorderSpeciesName[] = [
      "bush", "reed", "grass", "creeper", "tree", "vine", "flower", "herb", "umbel", "seedhead",
    ];
    const occurrenceRaw = num("occurrence", -1);
    out.push({
      id: value.id,
      kind: value.kind as PlantKind,
      side: value.side as PlantSide,
      line: Math.max(0, Math.round(num("line", 0))),
      frac: Math.min(1, Math.max(0, num("frac", 0))),
      fracX: Math.min(1, Math.max(0, num("fracX", 0.3))),
      tier: Math.min(1.6, Math.max(0.6, num("tier", 1))),
      seed: num("seed", 1) >>> 0,
      accent: value.accent === true,
      bornAt: 0,
      openedAt: value.openedAt === null || typeof value.openedAt === "number" ? 0 : null,
      word: typeof value.word === "string" && value.word.trim() !== "" ? value.word.slice(0, 40) : undefined,
      species: speciesNames.includes(value.species as BorderSpeciesName)
        ? (value.species as BorderSpeciesName)
        : undefined,
      occurrence: occurrenceRaw >= 0 && occurrenceRaw < 10000 ? Math.round(occurrenceRaw) : undefined,
    });
  }
  return out.slice(0, GARDEN_MAX_PLANTS);
}
