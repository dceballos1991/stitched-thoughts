// Word garden planting rules: pure decisions from what the writer typed.
// No React, no DOM — the garden component asks these which kind of ink a
// keystroke earns, then places it along the line. Tuned generous early
// (the first ten words already reward the writer) and over a long
// session (no growth cap: full spots mature the nearest plant instead).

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
  /** the rare denser part: a darker ink heart, never more than a few */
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
  /**
   * Growth-scheduler segment (wave 8): the plant animates in staged
   * segments (sprout, then grow steps) instead of one continuous rise.
   * `animTo` is the held growth at rest; while a segment runs,
   * `animFrom → animTo` eases from `animStartAt` over
   * `animDurationMs`. Absent on restored plants (fully grown).
   */
  animFrom?: number;
  animTo?: number;
  animStartAt?: number;
  animDurationMs?: number;
  /** tier before an at-target grow beat (garden-look): the beat holds
   *  growth at its target and eases tier from here to `tier`, instead
   *  of shrinking growth back and regrowing it (a visible pop) */
  animTierFrom?: number;
  /** logical growth destination earned from typing, 0..1 (segments chase it) */
  growthTarget?: number;
  /** a pause asked this bud to bloom once it has grown enough */
  bloomPending?: boolean;
  /**
   * Wither segment (garden-wither): set when the seeding word's count
   * in the text no longer covers this plant's occurrence. The plant
   * droops and fades over `witherDurationMs` from `witherStartAt`,
   * then the garden removes it. `witherDroopStartAt` is set only for
   * the capped set that earns the full droop; the rest fade in place.
   * Absent on living plants; never stored.
   */
  witherStartAt?: number;
  witherDurationMs?: number;
  witherDroopStartAt?: number;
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
  | "seedhead"
  | "fern"
  | "clover"
  | "oats"
  | "clock";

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
    // garden-tall: plants stand ~4x taller, so ordinary words root
    // less often — fewer, taller plants keep the air between them.
    return rand() < 0.62 ? { kind: "grass", tier: 0.85 + rand() * 0.4, accent: false } : null;
  }
  if (wordLength === 4) {
    return rand() < 0.42 ? { kind: "sprout", tier: 0.85 + rand() * 0.3, accent: false } : null;
  }
  if (wordLength === 3) {
    return rand() < 0.32 ? { kind: "sprout", tier: 0.85 + rand() * 0.3, accent: false } : null;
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

/** Lines per phone margin rhythm block (garden-tall: taller plants, wider spacing). */
export const NARROW_MARGIN_BLOCK = 10;

/**
 * Phone margin rhythm: lines fall in blocks of ten with one cluster of
 * two or three open lines and at least seven breathing lines. Margin
 * growth is offered only on open lines, so gutters never read as one
 * plant per line. The block seed keeps each cluster's place irregular.
 */
export function narrowMarginOpen(line: number): boolean {
  const safe = Math.max(0, Math.floor(line));
  const block = Math.floor(safe / NARROW_MARGIN_BLOCK);
  const rand = mulberry32(((block + 1) * 2654435761) >>> 0);
  const start = 1 + Math.floor(rand() * 3);
  const len = Math.min(2 + Math.floor(rand() * 2), NARROW_MARGIN_BLOCK - start);
  const offset = safe - block * NARROW_MARGIN_BLOCK;
  return offset >= start && offset < start + len;
}

/**
 * The side a phone gutter cluster grows on in this block of ten lines:
 * mostly alternating from block to block, with an irregular flip about
 * a third of the time so clusters do not march left-right-left in step.
 */
export function narrowClusterSide(line: number): "left" | "right" {
  const safe = Math.max(0, Math.floor(line));
  const block = Math.floor(safe / NARROW_MARGIN_BLOCK);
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

/**
 * Growth duration per plant (garden-tall, ~8–20 s, staged): tall
 * stems rise slowly and organically, leaves and nodes arriving as
 * grow steps land. Deterministic from the plant's own seed, so the
 * same plant unfurls at the same pace on every visit. Never a pop.
 */
export function growDurationMs(plant: Pick<Plant, "seed">): number {
  return 8000 + (plant.seed % 12000);
}

/** Slow maturation window after growth: a plant keeps filling out for a minute. */
export const MATURING_MS = 60_000;

function clamp01Plant(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Maturation 0..1: 0 while still growing, easing to 1 over the minute
 * after it finishes (more height, fuller leaf buckets). Restored plants
 * (bornAt 0) read as fully mature.
 */
export function maturationOf(plant: Pick<Plant, "bornAt" | "seed">, now: number): number {
  if (plant.bornAt <= 0) {
    return 1;
  }
  const age = now - plant.bornAt;
  const done = growDurationMs(plant);
  if (age <= done) {
    return 0;
  }
  const p = clamp01Plant((age - done) / MATURING_MS);
  return 1 - Math.pow(1 - p, 3);
}

/* ------------------------------------------------------------------ */
/* Growth staging (wave 8): every number below is a hash of the        */
/* plant's own seed, so the same words stage the same garden on        */
/* every visit — timing never enters the final shape.                  */
/* ------------------------------------------------------------------ */

/** Growth a fresh sprout animates to before it waits for grow steps. */
export function sproutTargetFor(kind: PlantKind): number {
  return kind === "stone" || kind === "pebbles" ? 0.55 : 0.45;
}

/** One grow step: a stage of height, a leaf, a bud — never the whole plant. */
export function growStepFor(plant: Pick<Plant, "seed">): number {
  return 0.17 + (plant.seed % 4) * 0.025;
}

/** Tier an at-target grow adds (taller, fuller), capped where storage caps. */
export function tierBoostFor(plant: Pick<Plant, "seed">): number {
  return 0.07 + (plant.seed % 4) * 0.02;
}

/** Logical growth destination: earned target, else held, else grown. */
export function targetOf(plant: Plant): number {
  return plant.growthTarget ?? plant.animTo ?? 1;
}

/**
 * One segment's duration (garden-tall): a sprout lifts its first
 * stem visibly over ~1.6–2.7 s (prompt, so the word-to-visible lag
 * stays short even though the plant is slow overall); grow steps
 * scale with their delta on the slow clock, so a tall plant takes
 * ~8–16 s to reach full height across its stages, leaves and nodes
 * arriving along the way. Deterministic from the plant's own seed.
 */
export function segmentDurationMs(from: number, to: number, seed: number, sprout: boolean): number {
  if (sprout) {
    return 1600 + (seed % 1100);
  }
  const delta = Math.max(0, to - from);
  return Math.round(1700 + delta * 4600 + (seed % 700));
}

/** Organic stagger between animation starts (slot-frees plus this gap). */
export function startGapMs(seed: number): number {
  return 90 + (seed % 5) * 45;
}

/** Quiet delay before a young plant finishes growing on its own. */
export function autoGrowDelayMs(seed: number): number {
  return 1800 + (seed % 2400);
}

/** Maturation in three buckets, so cached bitmaps change shape only now and then. */
export function maturationBucket(plant: Pick<Plant, "bornAt" | "seed">, now: number): number {
  const m = maturationOf(plant, now);
  return m < 0.05 ? 0 : m < 0.55 ? 1 : 2;
}

/**
 * Storage sanity bound only (a corrupted store cannot flood the sheet):
 * thousands of plants deep, far past any writing session. Growth itself
 * has no cap — the garden matures instead of stopping (see below).
 */
export const GARDEN_STORAGE_MAX_PLANTS = 8000;

/**
 * Phone ground band density where new ground growth matures the band's
 * existing plants instead of adding another root: the band keeps
 * evolving (plants grow larger and fuller) rather than refusing growth.
 * Seven tall roots across a phone band keep air between plants — a
 * fuller row reads as one smudgy mass, not a border.
 */
export const GARDEN_GROUND_DENSE = 7;

/** Desktop foot border density, the same rule at sheet width. */
export const GARDEN_BOTTOM_DENSE = 12;

/**
 * Mature the nearest suitable plant to a line/side instead of planting
 * anew: its tier rises (taller, fuller), and a finished closed bud
 * opens. Pure: returns a new array, the input is untouched. Used when
 * the spot a keystroke earned is already full, so the garden never
 * stops changing however long the session runs.
 */
function pickGrowIndex(plants: Plant[], line: number, side: PlantSide): number {
  const suitable = (plant: Plant): boolean =>
    plant.kind !== "stone" && plant.kind !== "pebbles" && plant.witherStartAt === undefined;
  const rank = (plant: Plant): [number, number, number] => [
    plant.side === side ? 0 : 1,
    Math.abs(plant.line - line),
    plant.seed % 9973,
  ];
  const candidates = plants
    .map((plant, index) => ({ plant, index }))
    .filter(({ plant }) => suitable(plant))
    .sort((a, b) => {
      const ra = rank(a.plant);
      const rb = rank(b.plant);
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
    });
  const pick = candidates.find(({ plant }) => plant.tier < 1.82) ?? candidates[0];
  return pick === undefined ? -1 : pick.index;
}

/**
 * The plant a grow step would land on: same side first, then nearest
 * line, deterministically. The scheduler grows this plant (in place)
 * instead of copying the array the way `matureNearestPlant` does.
 */
export function nearestGrowPlant(
  plants: Plant[],
  line: number,
  side: PlantSide,
): Plant | undefined {
  const index = pickGrowIndex(plants, line, side);
  return index < 0 ? undefined : plants[index];
}

export function matureNearestPlant(
  plants: Plant[],
  line: number,
  side: PlantSide,
  now: number,
): { plants: Plant[]; changed: boolean } {
  const pickIndex = pickGrowIndex(plants, line, side);
  const pick = pickIndex < 0 ? undefined : { plant: plants[pickIndex] as Plant, index: pickIndex };
  if (pick === undefined) {
    return { plants, changed: false };
  }
  const target = pick.plant;
  const grown = target.bornAt <= 0 || now - target.bornAt >= growDurationMs(target);
  const matured: Plant = {
    ...target,
    tier: Math.min(1.85, target.tier + 0.1 + (target.seed % 7) * 0.015),
    openedAt:
      target.kind === "bud" && target.openedAt === null && grown ? now : target.openedAt,
  };
  const next = plants.slice();
  next[pick.index] = matured;
  return { plants: next, changed: true };
}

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

/* ------------------------------------------------------------------ */
/* Wither survival (garden-wither): a word plant lives only while     */
/* the text still holds enough copies of its word. Every plant       */
/* carries `word` (the token that seeded it) and `occurrence` (how   */
/* many plants of that word came before it). A plant with word w and  */
/* occurrence k survives only while count(w) > k; otherwise it       */
/* withers. The three starters never wither from deletion, and a     */
/* plant with no word (the wordless starter stone) never withers     */
/* either. Counts use the same normalisation as planting: the        */
/* word's clean form (see cleanWordKey).                              */
/* ------------------------------------------------------------------ */

/**
 * Normalised key for a word token: lowercase letters only. This is
 * exactly `wordFeatures(token).clean` in grow/p8-border.ts (trailing
 * punctuation is stripped there, and the letter filter removes it
 * here), kept local so plants.ts stays free of a circular import.
 */
export function cleanWordKey(word: string): string {
  return word.toLowerCase().replace(/[^a-z]/g, "");
}

/** How often each word occurs in `text`, by clean key. Empty keys rest. */
export function wordCountsInText(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of text.split(/\s+/)) {
    if (token === "") {
      continue;
    }
    const key = cleanWordKey(token);
    if (key === "") {
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The three quiet starters never wither from deletion. */
export function isStarterPlant(plant: Pick<Plant, "id">): boolean {
  return plant.id.startsWith("starter-");
}

/**
 * Whether a plant still belongs to the text: starters always survive;
 * on an empty sheet nothing else does; wordless plants otherwise survive; a word plant survives only while its word
 * occurs more often than its occurrence.
 */
export function plantSurvives(
  plant: Pick<Plant, "id" | "word" | "occurrence">,
  counts: ReadonlyMap<string, number>,
): boolean {
  if (isStarterPlant(plant)) {
    return true;
  }
  // An empty sheet keeps only the starters: wordless plants (a bare
  // newline, a paste with no last word) go with everything else.
  if (counts.size === 0) {
    return false;
  }
  if (plant.word === undefined) {
    return true;
  }
  const key = cleanWordKey(plant.word);
  if (key === "") {
    return true;
  }
  return (counts.get(key) ?? 0) > (plant.occurrence ?? 0);
}

/**
 * Split living plants into those the text still holds and those that
 * must wither. Plants already withering are in neither list: their
 * fade simply runs out.
 */
export function partitionPlantsBySurvival(
  plants: readonly Plant[],
  counts: ReadonlyMap<string, number>,
): { kept: Plant[]; doomed: Plant[] } {
  const kept: Plant[] = [];
  const doomed: Plant[] = [];
  for (const plant of plants) {
    if (plant.witherStartAt !== undefined) {
      continue;
    }
    if (plantSurvives(plant, counts)) {
      kept.push(plant);
    } else {
      doomed.push(plant);
    }
  }
  return { kept, doomed };
}

/**
 * Plants worth storing alongside `text`: only survivors, and never a
 * plant mid-wither, so a reload shows the garden that matches the
 * text instead of resurrecting what already faded.
 */
export function survivingPlantsForStorage(plants: readonly Plant[], text: string): Plant[] {
  const counts = wordCountsInText(text);
  return plants.filter(
    (plant) => plant.witherStartAt === undefined && plantSurvives(plant, counts),
  );
}

/** Wither duration per plant (garden-wither, ~1.8–2.6 s, seeded). */
export function witherDurationMs(seed: number): number {
  return 1800 + (seed % 800);
}

/** True while a plant is drooping/fading away. */
export function isWithering(plant: Pick<Plant, "witherStartAt">): boolean {
  return plant.witherStartAt !== undefined;
}

/** Fade progress 0..1 of a wither at `now` (0 when not withering). */
export function witherFadeOf(plant: Plant, now: number): number {
  if (plant.witherStartAt === undefined) {
    return 0;
  }
  const duration = plant.witherDurationMs ?? witherDurationMs(plant.seed);
  if (duration <= 0) {
    return 1;
  }
  return clamp01Plant((now - plant.witherStartAt) / duration);
}

/** Droop progress 0..1 at `now` (0 for fade-only plants and growers). */
export function witherDroopOf(plant: Plant, now: number): number {
  if (plant.witherDroopStartAt === undefined) {
    return 0;
  }
  const duration = plant.witherDurationMs ?? witherDurationMs(plant.seed);
  if (duration <= 0) {
    return 1;
  }
  return clamp01Plant((now - plant.witherDroopStartAt) / duration);
}

/** True when a wither's fade has run out and the plant should be removed. */
export function witherFinished(plant: Plant, now: number): boolean {
  return plant.witherStartAt !== undefined && witherFadeOf(plant, now) >= 1;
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
      "fern", "clover", "oats", "clock",
    ];
    const occurrenceRaw = num("occurrence", -1);
    out.push({
      id: value.id,
      kind: value.kind as PlantKind,
      side: value.side as PlantSide,
      line: Math.max(0, Math.round(num("line", 0))),
      frac: Math.min(1, Math.max(0, num("frac", 0))),
      fracX: Math.min(1, Math.max(0, num("fracX", 0.3))),
      tier: Math.min(1.9, Math.max(0.6, num("tier", 1))),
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
  return out.slice(0, GARDEN_STORAGE_MAX_PLANTS);
}
