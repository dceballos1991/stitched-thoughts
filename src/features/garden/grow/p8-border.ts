// The planted border (final): every word grows a species-sized plant:
// rounded bushes, tall thin reeds, fine grasses, creepers, small
// trees, climbing vines, the odd flower, and three later arrivals —
// the leafy L-system herb (letters as grammar, from p1), umbel and
// star flowers for long nouns (from p6), and a phyllotaxis seed head
// kept as a rare special for the longest words (from p3). The word
// chooses the species (length, vowels, endings, punctuation); a
// seeded rng from the word itself grows the details, so the same
// word always grows the same plant and a sentence reads as a border
// a gardener laid out: tall toward the back, low at the front, in
// groups, with repetition varied by occurrence.
//
// Coordinates are height units: the base sits at (0, 0), up is +y,
// and a nominal full height is about 1. `order` is growth order
// 0..1 — stems first, leaves after, fruit and flowers last.
import { mulberry32, seedFromString } from "../plants";
import { growWord } from "./lsystem";

export type BorderSpecies =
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

/** Species small enough for a phone gutter; the rest belong in the ground band there. */
export const SMALL_BORDER_SPECIES: BorderSpecies[] = [
  "grass",
  "herb",
  "creeper",
  "flower",
  "umbel",
  "fern",
  "clover",
  "oats",
];

export type Pt = [number, number];

export type BorderPart =
  | { type: "stem"; points: Pt[]; w: number; alpha: number; order: number }
  | { type: "leaf"; base: Pt; tip: Pt; width: number; curve: number; alpha: number; order: number }
  | { type: "blade"; base: Pt; tip: Pt; width: number; curve: number; alpha: number; order: number }
  | { type: "petal"; cx: number; cy: number; angle: number; len: number; wid: number; alpha: number; order: number }
  | { type: "bud"; cx: number; cy: number; rx: number; ry: number; lean: number; alpha: number; order: number }
  | { type: "bell"; cx: number; cy: number; r: number; alpha: number; order: number }
  | { type: "dot"; x: number; y: number; r: number; alpha: number; accent: boolean; order: number }
  | { type: "wash"; x: number; y: number; rx: number; ry: number; alpha: number; order: number };

export type GrownBorderPlant = {
  species: BorderSpecies;
  word: string;
  punct: string;
  height: number;
  width: number;
  /** back row plants stand tall, front row low — for border layering */
  layer: "back" | "mid" | "front";
  accent: boolean;
  parts: BorderPart[];
};

export type WordFeatures = {
  clean: string;
  punct: string;
  len: number;
  vowels: number;
  vowelRatio: number;
  consonantClusters: number;
  ascenders: number;
  descenders: number;
  doubleLetter: boolean;
  endingLy: boolean;
  endingIng: boolean;
  endingEd: boolean;
  endingLong: boolean;
};

const VOWELS = new Set(["a", "e", "i", "o", "u", "y"]);
const ASCENDERS = new Set(["b", "d", "f", "h", "k", "l", "t"]);
const DESCENDERS = new Set(["g", "j", "p", "q", "y"]);

export function wordFeatures(rawWord: string): WordFeatures {
  const trimmed = (rawWord ?? "").trim();
  let punct = "";
  let body = trimmed;
  const tail = /([.!?,;:…—]+)$/.exec(trimmed);
  if (tail !== null) {
    punct = tail[1] ?? "";
    body = trimmed.slice(0, trimmed.length - punct.length);
  }
  const clean = body.toLowerCase().replace(/[^a-z]/g, "");
  let vowels = 0;
  let ascenders = 0;
  let descenders = 0;
  let clusters = 0;
  let run = 0;
  let doubleLetter = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i] as string;
    if (VOWELS.has(ch)) {
      vowels += 1;
      run = 0;
    } else {
      run += 1;
      if (run >= 3) {
        clusters += 1;
      }
    }
    if (ASCENDERS.has(ch)) ascenders += 1;
    if (DESCENDERS.has(ch)) descenders += 1;
    if (i > 0 && clean[i - 1] === ch) doubleLetter = true;
  }
  return {
    clean,
    punct,
    len: clean.length,
    vowels,
    vowelRatio: clean.length === 0 ? 0 : vowels / clean.length,
    consonantClusters: clusters,
    ascenders,
    descenders,
    doubleLetter,
    endingLy: clean.endsWith("ly") && clean.length >= 4,
    endingIng: clean.endsWith("ing") && clean.length >= 5,
    endingEd: clean.endsWith("ed") && clean.length >= 4,
    endingLong: /(tion|ness|ment|able|ible|ous|ful)$/.test(clean),
  };
}

/** Punctuation on the word (a stop, a question) blooms the flower species. */
export function speciesForWord(rawWord: string): BorderSpecies {
  const f = wordFeatures(rawWord);
  const hash = seedFromString(f.clean || "seed") % 1000;
  if (f.punct.includes("?") || f.punct.includes("…")) {
    return "flower";
  }
  if (f.punct.includes(".") || f.punct.includes("!")) {
    return hash < 55 ? "flower" : "bush";
  }
  // -ing gerunds climb; nouns that merely end in the letters (thing) do not
  if (f.endingIng && !f.clean.endsWith("thing")) {
    return "vine";
  }
  if (f.endingLy) {
    return "grass";
  }
  // The longest words carry the phyllotaxis seed head (p3), a rare
  // special: a disc of seeds wound by the golden angle on one stem.
  // The very longest of them sometimes blow a dandelion clock instead:
  // one stem, a halo of hairlines ending in single seeds.
  if (f.len >= 11) {
    return hash >= 700 ? "clock" : "seedhead";
  }
  // Long nouns carry umbels (p6): everything-thing words among them.
  if (f.clean.endsWith("thing") && f.len >= 7) {
    return "umbel";
  }
  // Descender-heavy words frond out like a fern: arching ribs with
  // paired leaflets, a silhouette no other species carries. (After the
  // -thing rule: everything carries two descenders but stays an umbel.)
  if (f.len >= 5 && f.descenders >= 2) {
    return "fern";
  }
  if (f.len >= 9 || (f.len >= 8 && f.endingLong)) {
    // long words full of tall letters stand like reeds; some carry
    // umbels; some hang loose panicles of oats; the rest branch as trees
    if (f.ascenders >= 4) return "reed";
    if (hash < 28) return "reed";
    if (hash < 58) return "umbel";
    if (hash < 120) return "oats";
    return "tree";
  }
  if (f.endingLong && f.len >= 7) {
    return "tree";
  }
  if (f.len <= 2) {
    // a lone vowel creeps along the ground; a lone consonant stands as
    // grass, and some short words settle as low clover
    if (f.vowels > 0 && f.vowels >= f.len - f.vowels) return "creeper";
    if (hash < 170) return "grass";
    return hash < 260 ? "clover" : "creeper";
  }
  if (f.len === 3) {
    if (f.descenders > 0) return "grass";
    const h100 = hash % 100;
    if (h100 < 45) return "grass";
    return h100 < 70 ? "clover" : "creeper";
  }
  if (f.consonantClusters >= 2 && f.vowelRatio < 0.4) {
    return "reed";
  }
  if (f.vowelRatio >= 0.52 || f.doubleLetter) {
    return "bush";
  }
  if (f.descenders > 0 && f.len >= 6 && f.ascenders <= 2) {
    return "vine";
  }
  if (f.len >= 6 && f.ascenders >= 3) {
    return "reed";
  }
  // Ordinary content words of five to seven letters sometimes flower
  // as a small umbel (p6's flower noun), rarer than the long-noun kind.
  const flowerHash = seedFromString(`${f.clean}#flower`) % 100;
  if (f.len >= 5 && f.len <= 7 && flowerHash < 13) {
    return "umbel";
  }
  // The leafy herb (p1): letters as an L-system grammar, alternate
  // leaves up one stem. Ordinary words land here often enough that a
  // border reads varied rather than repeated.
  if (f.len >= 4 && hash >= 130 && hash < 380) {
    return "herb";
  }
  if (f.len >= 7) {
    return hash < 500 ? "bush" : "tree";
  }
  return hash < 320 ? "bush" : hash < 520 ? "grass" : hash < 720 ? "herb" : "reed";
}

function layerOf(species: BorderSpecies): GrownBorderPlant["layer"] {
  if (species === "tree" || species === "reed" || species === "vine" || species === "umbel" || species === "seedhead" || species === "oats") return "back";
  if (species === "creeper" || species === "grass" || species === "clover") return "front";
  return "mid";
}

type Rng = () => number;

function stemPart(points: Pt[], w: number, alpha: number, order: number): BorderPart {
  return { type: "stem", points, w, alpha, order };
}

function leafPart(base: Pt, tip: Pt, width: number, curve: number, alpha: number, order: number): BorderPart {
  return { type: "leaf", base, tip, width, curve, alpha, order };
}

/** A gently S-curved stem from the base toward a tip, split into nodes. */
function curvedStem(rng: Rng, tipX: number, tipY: number, bend: number, nodes: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= nodes; i += 1) {
    const t = i / nodes;
    const sway = Math.sin(t * Math.PI * 0.9 + bend) * 0.035 * t;
    pts.push([tipX * t + sway, tipY * t]);
  }
  return pts;
}

function pointOn(pts: Pt[], t: number): Pt {
  const first = pts[0] as Pt;
  const last = pts[pts.length - 1] as Pt;
  if (pts.length < 2) return first;
  const scaled = Math.min(0.999, Math.max(0, t)) * (pts.length - 1);
  const i = Math.floor(scaled);
  const frac = scaled - i;
  const a = pts[i] as Pt;
  const b = pts[Math.min(pts.length - 1, i + 1)] as Pt;
  return [last[0] === a[0] ? a[0] : a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
}

function growBush(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  // A small branching shrub: shoots rise from staggered feet, each
  // throws two twiglets in its upper half, and tiny leaves sit ON the
  // twiglets (their bases are points of the twig itself), so the plant
  // reads as twigs with leaves rather than sticks under confetti.
  const stems = 4 + Math.floor(rng() * 3);
  const domeH = 0.44 + rng() * 0.14;
  const domeW = 0.42 + rng() * 0.12;
  const twigEnds: Pt[] = [];
  for (let i = 0; i < stems; i += 1) {
    const t = stems === 1 ? 0.5 : i / (stems - 1);
    const tip: Pt = [
      (t - 0.5) * domeW * 2 * 0.62 + (rng() - 0.5) * 0.12,
      domeH * (0.72 + Math.sin(t * Math.PI) * 0.34 + (rng() - 0.5) * 0.18),
    ];
    // feet spread under their tips, so shoots rise instead of crossing
    const bx = (t - 0.5) * 0.3 + (rng() - 0.5) * 0.12;
    const raw = curvedStem(rng, tip[0], tip[1], rng() * 6.3, 4);
    const pts = raw.map((p, k): Pt => [p[0] + bx * (1 - k / (raw.length - 1)), p[1]]);
    parts.push(stemPart(pts, 0.009, 0.5, 0.05 + i * 0.03));
    const outSide = tip[0] >= bx ? 1 : -1;
    for (let tw = 0; tw < 2; tw += 1) {
      const at = 0.34 + tw * 0.26 + rng() * 0.06;
      const base = pointOn(pts, at);
      const side = tw === 0 ? outSide : -outSide;
      const tlen = 0.13 + rng() * 0.07;
      const end: Pt = [
        base[0] + side * tlen * (0.55 + rng() * 0.3),
        base[1] + tlen * (0.75 + rng() * 0.3),
      ];
      const twig: Pt[] = [
        base,
        [(base[0] + end[0]) / 2 + (rng() - 0.5) * 0.03, (base[1] + end[1]) / 2],
        end,
      ];
      parts.push(stemPart(twig, 0.006, 0.46, 0.22 + i * 0.02 + tw * 0.05));
      twigEnds.push(end);
      const onTwig = 3 + Math.floor(rng() * 2);
      for (let j = 0; j < onTwig; j += 1) {
        const p = pointOn(twig, 0.25 + (j / Math.max(1, onTwig - 1)) * 0.7);
        const lside = j % 2 === 0 ? -1 : 1;
        const llen = 0.09 + rng() * 0.06;
        parts.push(
          leafPart(
            p,
            [p[0] + lside * llen * (0.45 + rng() * 0.35), p[1] + llen * (0.65 + rng() * 0.3)],
            0.045 + rng() * 0.025,
            lside * 0.02,
            0.5 + rng() * 0.22,
            0.32 + at * 0.3 + j * 0.03,
          ),
        );
      }
    }
    // a leaf or two right at the shoot tip
    const tt = pointOn(pts, 0.96);
    parts.push(
      leafPart(tt, [tt[0] + outSide * 0.07, tt[1] + 0.09], 0.05, outSide * 0.02, 0.55, 0.55 + i * 0.02),
    );
  }
  const berries = accent ? 3 : rng() < 0.5 ? 2 + Math.floor(rng() * 2) : 0;
  for (let i = 0; i < berries && twigEnds.length > 0; i += 1) {
    const end = twigEnds[Math.floor(rng() * twigEnds.length)] as Pt;
    parts.push({
      type: "dot",
      x: end[0] + (rng() - 0.5) * 0.05,
      y: end[1] + (rng() - 0.5) * 0.04,
      r: 0.015 + rng() * 0.006,
      alpha: 0.8,
      accent: accent && i === 0,
      order: 0.82,
    });
  }
  parts.push({ type: "wash", x: 0, y: 0.015, rx: domeW * 0.8, ry: 0.07, alpha: 0.022, order: 0 });
  return { height: domeH + 0.2, width: domeW * 2 + 0.24 };
}

function growReed(rng: Rng, parts: BorderPart[], foxglove: boolean): { height: number; width: number } {
  const stems = 2 + Math.floor(rng() * 2);
  const baseH = 0.92 + rng() * 0.22;
  let maxX = 0.2;
  for (let i = 0; i < stems; i += 1) {
    const t = stems === 1 ? 0.5 : i / (stems - 1);
    const bx = (t - 0.5) * 0.3;
    const hgt = baseH * (0.78 + rng() * 0.3) * (1 - Math.abs(t - 0.5) * 0.25);
    const tip: Pt = [bx + (rng() - 0.5) * 0.14, hgt];
    const pts = curvedStem(rng, tip[0], tip[1], rng() * 6.3, 6).map(
      (p): Pt => [p[0] + bx * (1 - p[1] / hgt), p[1]],
    );
    parts.push(stemPart(pts, 0.01, 0.5, 0.05 + i * 0.04));
    maxX = Math.max(maxX, Math.abs(tip[0]) + 0.16);
    // long thin leaves spiralling up the stem — sparse, never a column
    const leafPairs = 2;
    for (let j = 0; j < leafPairs; j += 1) {
      const at = 0.25 + j * 0.22 + rng() * 0.06;
      const p = pointOn(pts, at);
      const side = j % 2 === 0 ? -1 : 1;
      const len = hgt * (0.24 - j * 0.04) * (0.8 + rng() * 0.4);
      parts.push({
        type: "blade",
        base: p,
        tip: [p[0] + side * len * 0.55, p[1] + len * 0.75],
        width: 0.015,
        curve: side * 0.05,
        alpha: 0.46 + rng() * 0.22,
        order: 0.3 + j * 0.12,
      });
    }
    if (foxglove) {
      const bells = 3 + Math.floor(rng() * 2);
      for (let bI = 0; bI < bells; bI += 1) {
        const at = 0.62 + (bI / bells) * 0.36;
        const p = pointOn(pts, at);
        const side = bI % 2 === 0 ? -1 : 1;
        parts.push({
          type: "bell",
          cx: p[0] + side * 0.045,
          cy: p[1] - 0.02,
          r: 0.03 * (1 - bI / (bells + 2)),
          alpha: 0.32 + rng() * 0.18,
          order: 0.7 + bI * 0.03,
        });
      }
    } else {
      const spray = 3 + Math.floor(rng() * 3);
      for (let sI = 0; sI < spray; sI += 1) {
        const spread = (sI / Math.max(1, spray - 1) - 0.5) * 0.9;
        const len = 0.12 + rng() * 0.07;
        const ex = tip[0] + Math.sin(spread) * len;
        const ey = tip[1] + Math.cos(spread) * len;
        parts.push(stemPart([tip, [tip[0] + Math.sin(spread) * len * 0.4, tip[1] + len * 0.5], [ex, ey]], 0.007, 0.42, 0.75));
        parts.push({ type: "dot", x: ex, y: ey, r: 0.011 + rng() * 0.006, alpha: 0.55, accent: false, order: 0.85 });
      }
    }
  }
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.2, ry: 0.06, alpha: 0.022, order: 0 });
  return { height: baseH * 1.12, width: maxX * 2 };
}

function growGrass(rng: Rng, parts: BorderPart[]): { height: number; width: number } {
  const blades = 6 + Math.floor(rng() * 3);
  let maxH = 0.4;
  // one lean per tuft, mostly upright: neighbours must never mirror
  // into a repeated V/W fence along the soil line
  const plantLean = (rng() - 0.5) * 0.2;
  for (let i = 0; i < blades; i += 1) {
    const t = blades === 1 ? 0.5 : i / (blades - 1);
    const spread = (t - 0.5) * 2;
    const len = 0.44 + rng() * 0.36;
    const tip: Pt = [
      spread * 0.22 + plantLean * len + (rng() - 0.5) * 0.2,
      len * (1 - Math.abs(spread) * 0.15),
    ];
    maxH = Math.max(maxH, len);
    parts.push({
      type: "blade",
      base: [spread * 0.05 + (rng() - 0.5) * 0.05, 0],
      tip,
      width: 0.02 + rng() * 0.01,
      curve: spread * 0.09 + (rng() - 0.5) * 0.08,
      alpha: 0.52 + rng() * 0.25,
      order: 0.08 + Math.abs(spread) * 0.15 + rng() * 0.1,
    });
  }
  // some tufts carry a seed spike or two above the blades: one thin
  // stem with a short dotted head, the meadow-grass silhouette
  if (rng() < 0.45) {
    const spikes = 1 + Math.floor(rng() * 2);
    for (let sI = 0; sI < spikes; sI += 1) {
      const bx = (rng() - 0.5) * 0.1;
      const sh = maxH * (1.25 + rng() * 0.3);
      const sx = bx + plantLean * sh + (rng() - 0.5) * 0.12;
      const pts = curvedStem(rng, sx, sh, rng() * 6.3, 5).map(
        (p, k, arr): Pt => [p[0] + bx * (1 - k / (arr.length - 1)), p[1]],
      );
      parts.push(stemPart(pts, 0.007, 0.5, 0.3 + sI * 0.06));
      const grains = 4 + Math.floor(rng() * 3);
      for (let gI = 0; gI < grains; gI += 1) {
        const p = pointOn(pts, 0.68 + (gI / Math.max(1, grains - 1)) * 0.3);
        const side = gI % 2 === 0 ? -1 : 1;
        parts.push({
          type: "dot",
          x: p[0] + side * (0.015 + rng() * 0.015),
          y: p[1] + rng() * 0.015,
          r: 0.011 + rng() * 0.005,
          alpha: 0.65,
          accent: false,
          order: 0.68 + gI * 0.02,
        });
      }
      maxH = Math.max(maxH, sh);
    }
  }
  parts.push({ type: "wash", x: 0, y: 0.012, rx: 0.2, ry: 0.05, alpha: 0.02, order: 0 });
  return { height: maxH + 0.05, width: 0.72 };
}

function growCreeper(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const runners = 3 + Math.floor(rng() * 2);
  let maxX = 0.3;
  for (let rI = 0; rI < runners; rI += 1) {
    const dir = rI % 2 === 0 ? -1 : 1;
    const reach = (0.34 + rng() * 0.22) * (rI === 0 ? 1 : 0.75);
    // a soft, wavy runner: one smooth wave per runner (fixed phase and
    // frequency), thinning toward the tip — never a jittery twig
    const wavePhase = rng() * Math.PI * 2;
    const waveFreq = 1.5 + rng() * 0.8;
    const pts: Pt[] = [];
    const nodes = 7;
    for (let i = 0; i <= nodes; i += 1) {
      const t = i / nodes;
      pts.push([
        dir * reach * t,
        Math.sin(t * Math.PI * waveFreq + wavePhase) * 0.05 * t + t * t * 0.045,
      ]);
    }
    parts.push(stemPart(pts, 0.009, 0.44, 0.08 + rI * 0.06));
    maxX = Math.max(maxX, reach + 0.24);
    // few, larger round leaves alternate along the runner and lift
    // clear of the soil line, each side catching the light in turn;
    // crowded small leaves here read as one dark ground smudge
    const leaves = 3 + Math.floor(rng() * 2);
    for (let lI = 0; lI < leaves; lI += 1) {
      const p = pointOn(pts, 0.18 + (lI / Math.max(1, leaves - 1)) * 0.68);
      const side = lI % 2 === 0 ? -1 : 1;
      const len = 0.14 + rng() * 0.06;
      parts.push(
        leafPart(
          p,
          [p[0] + side * len * 0.45 + dir * len * (0.1 + rng() * 0.25), p[1] + len * (0.95 + rng() * 0.35)],
          len * (0.72 + rng() * 0.12),
          (rng() - 0.5) * 0.03,
          0.42 + rng() * 0.2,
          0.3 + lI * 0.1,
        ),
      );
    }
    // one or two tiny five-petal flowers riding above the runner
    const flowerCount = (rng() < 0.78 ? 1 : 0) + (rng() < 0.3 ? 1 : 0);
    for (let fI = 0; fI < flowerCount; fI += 1) {
      const p = pointOn(pts, 0.42 + fI * 0.36 + (rng() - 0.5) * 0.06);
      const cx = p[0] + dir * 0.03;
      const cy = p[1] + 0.09 + rng() * 0.03;
      parts.push(stemPart([p, [cx, cy - 0.03], [cx, cy]], 0.006, 0.42, 0.5 + fI * 0.08));
      const petals = 5;
      for (let pI = 0; pI < petals; pI += 1) {
        const angle = -Math.PI / 2 + (pI * Math.PI * 2) / petals + (rng() - 0.5) * 0.2;
        const len = 0.038 + rng() * 0.01;
        parts.push({ type: "petal", cx, cy, angle, len, wid: len * 0.55, alpha: 0.3, order: 0.62 + fI * 0.08 });
      }
      parts.push({
        type: "dot",
        x: cx,
        y: cy,
        r: 0.015,
        alpha: 0.9,
        accent: accent && rI === 0 && fI === 0,
        order: 0.8,
      });
    }
    // a curling tendril at the runner's end
    const end = pts[pts.length - 1] as Pt;
    const curl: Pt[] = [];
    for (let i = 0; i <= 6; i += 1) {
      const a = (i / 6) * Math.PI * 3.2;
      const rr = 0.05 * (1 - i / 9);
      curl.push([end[0] + Math.cos(a) * rr + dir * i * 0.008, end[1] + Math.sin(a) * rr + 0.03]);
    }
    parts.push(stemPart(curl, 0.006, 0.45, 0.75));
  }
  parts.push({ type: "wash", x: 0, y: 0.012, rx: maxX, ry: 0.05, alpha: 0.018, order: 0 });
  return { height: 0.36, width: maxX * 2 };
}

function growTree(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const trunkH = 0.42 + rng() * 0.14;
  const lean = (rng() - 0.5) * 0.16;
  const trunk = curvedStem(rng, lean, trunkH, rng() * 6.3, 5);
  parts.push(stemPart(trunk, 0.02, 0.5, 0.04));
  const fork = pointOn(trunk, 0.82);
  const branches = 3 + Math.floor(rng() * 2);
  const canopyH = trunkH + 0.34 + rng() * 0.12;
  let maxX = 0.3;
  for (let i = 0; i < branches; i += 1) {
    const t = branches === 1 ? 0.5 : i / (branches - 1);
    const tip: Pt = [lean + (t - 0.5) * 0.78 + (rng() - 0.5) * 0.08, canopyH * (0.82 + Math.sin(t * Math.PI) * 0.22 + (rng() - 0.5) * 0.16)];
    const pts: Pt[] = [fork, [(fork[0] + tip[0]) / 2 + (rng() - 0.5) * 0.12, (fork[1] + tip[1]) / 2], tip];
    parts.push(stemPart(pts, 0.013, 0.48, 0.18 + i * 0.05));
    maxX = Math.max(maxX, Math.abs(tip[0]) + 0.2);
    // Leaves grow FROM the branch tip outward (base at the tip, never
    // scattered around it), with a pair midway along the branch, so the
    // canopy hangs on the wood instead of floating past it.
    const outAngle = Math.atan2(tip[1] - fork[1], tip[0] - fork[0]);
    const cluster = 4 + Math.floor(rng() * 3);
    for (let j = 0; j < cluster; j += 1) {
      const a = outAngle + (j / Math.max(1, cluster - 1) - 0.5) * 1.9 + (rng() - 0.5) * 0.35;
      const len = 0.12 + rng() * 0.07;
      parts.push(
        leafPart(tip, [tip[0] + Math.cos(a) * len, tip[1] + Math.sin(a) * len], 0.055 + rng() * 0.03, (rng() - 0.5) * 0.04, 0.48 + rng() * 0.22, 0.4 + rng() * 0.3),
      );
    }
    const midP = pointOn(pts, 0.62);
    for (const s of [-1, 1]) {
      const a = outAngle + s * (0.9 + rng() * 0.3);
      const len = 0.1 + rng() * 0.05;
      parts.push(
        leafPart(midP, [midP[0] + Math.cos(a) * len, midP[1] + Math.sin(a) * len], 0.05 + rng() * 0.02, s * 0.03, 0.46 + rng() * 0.2, 0.36 + rng() * 0.2),
      );
    }
    if (rng() < 0.5) {
      parts.push({ type: "dot", x: tip[0] + (rng() - 0.5) * 0.16, y: tip[1] + (rng() - 0.5) * 0.1, r: 0.013, alpha: 0.55, accent: accent, order: 0.85 });
    }
  }
  parts.push({ type: "wash", x: lean * 0.5, y: 0.015, rx: maxX * 0.8, ry: 0.07, alpha: 0.022, order: 0 });
  return { height: canopyH + 0.14, width: maxX * 2 };
}

function growVine(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const hgt = 0.88 + rng() * 0.2;
  const wander = 0.1 + rng() * 0.08;
  const pts: Pt[] = [];
  const nodes = 9;
  for (let i = 0; i <= nodes; i += 1) {
    const t = i / nodes;
    pts.push([Math.sin(t * Math.PI * 2.4 + rng() * 0.4) * wander * t, hgt * t]);
  }
  parts.push(stemPart(pts, 0.01, 0.48, 0.05));
  let maxX = 0.24;
  const leafCount = 4 + Math.floor(rng() * 2);
  for (let i = 0; i < leafCount; i += 1) {
    const at = 0.18 + (i / leafCount) * 0.76;
    const p = pointOn(pts, at);
    const side = i % 2 === 0 ? -1 : 1;
    const len = 0.13 + rng() * 0.07;
    parts.push(
      leafPart(p, [p[0] + side * len * 0.85, p[1] + len * 0.45], 0.055 + rng() * 0.025, side * 0.03, 0.44 + rng() * 0.22, 0.25 + i * 0.07),
    );
    maxX = Math.max(maxX, Math.abs(p[0]) + len);
    // flowering vine: small five-petal blooms ride two of the nodes on
    // a short stalk, so the climber carries flowers, not only tendrils
    if (i === 1 || i === leafCount - 1) {
      const fx = p[0] - side * 0.05 + (rng() - 0.5) * 0.04;
      const fy = p[1] + 0.11 + rng() * 0.04;
      parts.push(stemPart([p, [fx, fy - 0.04], [fx, fy]], 0.006, 0.46, 0.5 + i * 0.04));
      for (let pI = 0; pI < 5; pI += 1) {
        const angle = -Math.PI / 2 + (pI * Math.PI * 2) / 5 + (rng() - 0.5) * 0.2;
        const plen = 0.042 + rng() * 0.012;
        parts.push({ type: "petal", cx: fx, cy: fy, angle, len: plen, wid: plen * 0.55, alpha: 0.34, order: 0.62 + i * 0.04 });
      }
      parts.push({
        type: "dot",
        x: fx,
        y: fy,
        r: 0.016,
        alpha: 0.9,
        accent: accent && i === 1,
        order: 0.8,
      });
    }
    if (i % 3 === 1) {
      const curl: Pt[] = [];
      for (let j = 0; j <= 6; j += 1) {
        const a = (j / 6) * Math.PI * 3;
        const rr = 0.045 * (1 - j / 9);
        curl.push([p[0] - side * 0.03 + Math.cos(a) * rr, p[1] + 0.05 + Math.sin(a) * rr]);
      }
      parts.push(stemPart(curl, 0.006, 0.42, 0.55 + i * 0.05));
    }
  }
  const tip = pts[pts.length - 1] as Pt;
  const tipCurl: Pt[] = [];
  for (let j = 0; j <= 6; j += 1) {
    const a = (j / 6) * Math.PI * 3.4;
    const rr = 0.05 * (1 - j / 10);
    tipCurl.push([tip[0] + Math.cos(a) * rr, tip[1] + 0.04 + Math.sin(a) * rr]);
  }
  parts.push(stemPart(tipCurl, 0.007, 0.45, 0.8));
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.18, ry: 0.05, alpha: 0.02, order: 0 });
  return { height: hgt + 0.1, width: maxX * 2 };
}

function growFlower(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const hgt = 0.78 + rng() * 0.14;
  const lean = (rng() - 0.5) * 0.2;
  const pts = curvedStem(rng, lean, hgt, rng() * 6.3, 6);
  parts.push(stemPart(pts, 0.01, 0.48, 0.05));
  const basal = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < basal; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const len = 0.22 + rng() * 0.12;
    parts.push({
      type: "blade",
      base: [side * 0.02, 0.01],
      tip: [side * len * 0.8, len * 0.62],
      width: 0.022,
      curve: side * 0.04,
      alpha: 0.36 + rng() * 0.16,
      order: 0.2 + i * 0.08,
    });
  }
  const mid = pointOn(pts, 0.45);
  const midSide = rng() < 0.5 ? -1 : 1;
  parts.push(
    leafPart(mid, [mid[0] + midSide * 0.16, mid[1] + 0.1], 0.034, midSide * 0.03, 0.4, 0.35),
  );
  const cx = lean;
  const cy = hgt + 0.05;
  parts.push({ type: "bud", cx, cy: cy - 0.02, rx: 0.05, ry: 0.09, lean: lean * 0.4, alpha: 0.42, order: 0.62 });
  const petals = rng() < 0.5 ? 5 : 6;
  for (let i = 0; i < petals; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / petals + (rng() - 0.5) * 0.25;
    const len = 0.12 + rng() * 0.04;
    parts.push({ type: "petal", cx, cy, angle, len, wid: len * 0.42, alpha: 0.26 + rng() * 0.12, order: 0.72 });
  }
  parts.push({ type: "dot", x: cx, y: cy, r: 0.02, alpha: 0.75, accent: accent, order: 0.9 });
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.15, ry: 0.045, alpha: 0.02, order: 0 });
  return { height: hgt + 0.2, width: 0.56 };
}

/** One umbel head: rays from a point, florets dotted along them (p6). */
function umbelHead(
  rng: Rng,
  parts: BorderPart[],
  cx: number,
  cy: number,
  scale: number,
  order: number,
  accent: boolean,
): void {
  const rays = 6 + Math.floor(rng() * 3);
  for (let i = 0; i < rays; i += 1) {
    const a = -1.05 + (rays === 1 ? 0 : (i / (rays - 1)) * 2.1) + (rng() - 0.5) * 0.14;
    const len = (0.14 + rng() * 0.05) * scale * (1 - Math.abs(a) * 0.18);
    const ex = cx + Math.sin(a) * len;
    const ey = cy + Math.cos(a) * len;
    const mx = cx + Math.sin(a) * len * 0.45;
    const my = cy + Math.cos(a) * len * 0.45;
    parts.push(stemPart([[cx, cy], [mx, my], [ex, ey]], 0.006, 0.4, order));
    const florets = 2 + Math.floor(rng() * 2);
    for (let j = 0; j < florets; j += 1) {
      const t = 0.55 + (florets === 1 ? 0.45 : (j / (florets - 1)) * 0.5);
      const accentDot = accent && i === Math.floor(rays / 2) && j === florets - 1;
      parts.push({
        type: "dot",
        x: cx + Math.sin(a) * len * t + (rng() - 0.5) * 0.035 * scale,
        y: cy + Math.cos(a) * len * t + (rng() - 0.5) * 0.03 * scale,
        r: (accentDot ? 0.016 : 0.009 + rng() * 0.006) * scale,
        alpha: accentDot ? 0.8 : 0.48,
        accent: accentDot,
        order: order + 0.07,
      });
    }
  }
}

function growUmbel(
  rng: Rng,
  parts: BorderPart[],
  accent: boolean,
  wordLen: number,
): { height: number; width: number } {
  const big = wordLen >= 8;
  const scale = big ? 1 : 0.82;
  const hgt = 0.88 * scale;
  const lean = (rng() - 0.5) * 0.18;
  const pts = curvedStem(rng, lean, hgt, rng() * 6.3, 6);
  parts.push(stemPart(pts, 0.01, 0.48, 0.05));
  // alternate leaves up the stem, broader low down
  const leafCount = big ? 3 : 2;
  for (let i = 0; i < leafCount; i += 1) {
    const p = pointOn(pts, 0.22 + i * 0.22);
    const side = i % 2 === 0 ? -1 : 1;
    const len = (0.19 - i * 0.03) * scale;
    parts.push(
      leafPart(p, [p[0] + side * len * 0.85, p[1] + len * 0.5], 0.038 * scale, side * 0.03, 0.4, 0.3 + i * 0.1),
    );
  }
  parts.push({
    type: "blade",
    base: [0, 0.01],
    tip: [0.2 * scale, 0.16 * scale],
    width: 0.02,
    curve: 0.04,
    alpha: 0.38,
    order: 0.2,
  });
  if (big) {
    // two side branches carry smaller umbels below the main head
    const branchCount = 2;
    for (let i = 0; i < branchCount; i += 1) {
      const at = pointOn(pts, 0.72 - i * 0.12);
      const side = i === 0 ? 1 : -1;
      const tip: Pt = [at[0] + side * (0.22 + rng() * 0.08), at[1] + 0.16 + rng() * 0.05];
      parts.push(
        stemPart([at, [(at[0] + tip[0]) / 2, (at[1] + tip[1]) / 2 + 0.04], tip], 0.007, 0.45, 0.32 + i * 0.08),
      );
      umbelHead(rng, parts, tip[0], tip[1], 0.55, 0.62 + i * 0.06, false);
    }
  }
  umbelHead(rng, parts, lean, hgt + 0.02, scale, 0.7, accent);
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.16, ry: 0.045, alpha: 0.02, order: 0 });
  return { height: hgt + 0.28 * scale, width: 0.66 };
}

function growSeedheadDisc(
  rng: Rng,
  parts: BorderPart[],
  wordLen: number,
  accent: boolean,
): { height: number; width: number } {
  // p3's phyllotaxis, kept ink-quiet: one stem, a disc of seeds wound
  // centre-out by the golden angle, awns on the outer third.
  const lean = (rng() - 0.5) * 0.16;
  const stemH = 0.66;
  const pts = curvedStem(rng, lean * 0.6, stemH, rng() * 6.3, 6);
  parts.push(stemPart(pts, 0.009, 0.48, 0.05));
  const mid = pointOn(pts, 0.4);
  const midSide = rng() < 0.5 ? -1 : 1;
  parts.push(
    leafPart(mid, [mid[0] + midSide * 0.17, mid[1] + 0.09], 0.034, midSide * 0.03, 0.4, 0.32),
  );
  parts.push({
    type: "blade",
    base: [-midSide * 0.02, 0.01],
    tip: [-midSide * 0.18, 0.14],
    width: 0.02,
    curve: -midSide * 0.04,
    alpha: 0.38,
    order: 0.2,
  });
  const cx = lean * 0.7;
  const cy = stemH + 0.13;
  const radius = 0.16 + Math.min(wordLen, 14) * 0.004;
  const count = 44;
  const phase = rng() * Math.PI * 2;
  const golden = 2.399963;
  const dotR = (radius / Math.sqrt(count)) * 0.55;
  for (let k = 0; k < count; k += 1) {
    const rr = radius * Math.sqrt((k + 0.5) / count);
    const th = phase + k * golden;
    const x = cx + Math.cos(th) * rr;
    const y = cy + Math.sin(th) * rr * 0.82;
    const order = 0.55 + (k / count) * 0.38;
    parts.push({
      type: "dot",
      x,
      y,
      r: dotR * (0.8 + rng() * 0.35),
      alpha: 0.38 - 0.14 * (rr / radius),
      accent: accent && k === 0,
      order,
    });
    if (rr / radius > 0.62 && k % 3 === 0) {
      parts.push(
        stemPart(
          [
            [x, y],
            [cx + Math.cos(th) * rr * 1.1, cy + Math.sin(th) * rr * 0.82 * 1.1],
            [cx + Math.cos(th) * rr * 1.24, cy + Math.sin(th) * rr * 0.82 * 1.24],
          ],
          0.005,
          0.3,
          order,
        ),
      );
    }
  }
  parts.push({ type: "dot", x: cx, y: cy, r: 0.015, alpha: 0.65, accent: accent, order: 0.94 });
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.15, ry: 0.045, alpha: 0.02, order: 0 });
  return { height: cy + radius * 0.82 + 0.05, width: radius * 2 + 0.34 };
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** The p1 L-system herb, converted into border parts (letters as grammar). */
function growHerb(
  cleanWord: string,
  occurrence: number,
  parts: BorderPart[],
  accent: boolean,
): { height: number; width: number } {
  const lp = growWord(cleanWord, { variantSeed: occurrence });
  // Short words grow short herbs in the grammar; scale the whole plant
  // up toward a full border height so it holds its own among bushes.
  const s = lp.height > 0 ? Math.min(2.2, Math.max(1, 0.95 / lp.height)) : 1;
  const X = (gx: number) => (gx - lp.baseX) * s;
  const Y = (gy: number) => (gy - lp.baseY) * s;
  // Chain each turtle path's steps into one stem part (garden-tall):
  // per-step fragments each took the growth budget's partial reveal,
  // leaving a bare gap at every joint while the plant grew — at tall
  // heights that read as a dashed stem. One part per path lets the
  // budget cut the stem's tip instead, joints intact all the way.
  const byPath = new Map<number, { points: Pt[]; first: (typeof lp.segments)[number] }>();
  for (const seg of lp.segments) {
    const run = byPath.get(seg.path) ?? { points: [], first: seg };
    if (run.points.length === 0) {
      run.points.push([X(seg.x1), Y(seg.y1)]);
    }
    run.points.push([X(seg.cx), Y(seg.cy)], [X(seg.x2), Y(seg.y2)]);
    byPath.set(seg.path, run);
  }
  for (const run of byPath.values()) {
    const seg = run.first;
    parts.push(
      stemPart(
        run.points,
        Math.min(0.028, Math.max(0.006, ((seg.w1 + seg.w2) / 2) * s * 0.8)),
        seg.order === 0 ? 0.52 : seg.order === 1 ? 0.46 : 0.4,
        0.04 + seg.birth * 0.5,
      ),
    );
  }
  for (const node of lp.nodes) {
    parts.push({
      type: "dot",
      x: X(node.x),
      y: Y(node.y),
      r: Math.min(0.013, node.r * s * 0.7),
      alpha: 0.38,
      accent: false,
      order: 0.3 + node.birth * 0.3,
    });
  }
  for (const bud of lp.buds) {
    const bx = X(bud.x);
    const by = Y(bud.y);
    const len = Math.max(0.04, bud.size * s * 1.15);
    parts.push(
      leafPart(
        [bx, by],
        [bx + Math.cos(bud.angle) * len, by + Math.sin(bud.angle) * len],
        Math.max(0.02, bud.size * s * 0.75),
        0.012,
        0.45,
        0.55 + bud.birth * 0.2,
      ),
    );
  }
  for (const leaf of lp.leaves) {
    const baseA = leaf.droop ? leaf.angle : lerpAngle(leaf.angle, Math.PI / 2, 0.38);
    const tipA = baseA + leaf.curve * 0.5;
    const bx = X(leaf.x);
    const by = Y(leaf.y);
    parts.push(
      leafPart(
        [bx, by],
        [bx + Math.cos(tipA) * leaf.len * s, by + Math.sin(tipA) * leaf.len * s],
        Math.max(0.015, leaf.wid * s * 1.35),
        leaf.curve * leaf.len * s * 0.16,
        leaf.alpha * 0.62,
        0.3 + leaf.birth * 0.35,
      ),
    );
  }
  if (lp.pebble !== null) {
    parts.push({
      type: "wash",
      x: X(lp.pebble.x),
      y: Y(lp.pebble.y),
      rx: lp.pebble.rx * s,
      ry: lp.pebble.ry * s,
      alpha: 0.05,
      order: 0.02,
    });
  }
  const term = lp.terminal;
  if (term !== null && term.kind !== "leaf") {
    const tx = X(term.x);
    const ty = Y(term.y);
    const dirx = Math.cos(term.angle);
    const diry = Math.sin(term.angle);
    const cx = tx + dirx * term.size * s * 0.42;
    const cy = ty + diry * term.size * s * 0.42;
    if (term.kind === "bud") {
      parts.push({
        type: "bud",
        cx,
        cy,
        rx: Math.max(0.016, term.size * s * 0.45),
        ry: Math.max(0.024, term.size * s * 0.38),
        lean: -term.angle,
        alpha: 0.36,
        order: 0.72,
      });
    } else if (term.kind === "flower") {
      for (const petal of term.petals) {
        const plen = term.size * s * 0.85 * petal.lenF;
        parts.push({
          type: "petal",
          cx,
          cy,
          angle: -(term.angle + petal.angle),
          len: plen,
          wid: plen * petal.widF * 0.7,
          alpha: 0.22,
          order: 0.78,
        });
      }
      parts.push({ type: "dot", x: cx, y: cy, r: Math.max(0.01, term.size * s * 0.12), alpha: 0.7, accent: accent, order: 0.9 });
    } else {
      for (const sd of term.seeds) {
        const a = term.angle + sd.angleOff;
        const ex = tx + Math.cos(a) * sd.len * s;
        const ey = ty + Math.sin(a) * sd.len * s;
        parts.push(
          stemPart(
            [
              [tx, ty],
              [tx + Math.cos(a) * sd.len * s * 0.5, ty + Math.sin(a) * sd.len * s * 0.5],
              [ex, ey],
            ],
            0.006,
            0.38,
            0.75,
          ),
        );
        parts.push({ type: "dot", x: ex, y: ey, r: sd.dotR * s, alpha: 0.55, accent: false, order: 0.85 });
        for (const extra of sd.extra) {
          parts.push({
            type: "dot",
            x: tx + (ex - tx) * extra.t,
            y: ty + (ey - ty) * extra.t,
            r: sd.dotR * s * extra.r,
            alpha: 0.45,
            accent: false,
            order: 0.82,
          });
        }
      }
    }
  }
  parts.push({
    type: "wash",
    x: X(lp.footX),
    y: 0.012,
    rx: Math.max(0.08, lp.width * 0.3),
    ry: 0.05,
    alpha: 0.02,
    order: 0,
  });
  return { height: Math.max(0.3, lp.height * s), width: Math.max(0.3, lp.width * s) };
}

/** A fern: arching fronds, each a rib with paired leaflets shrinking to the drooping tip. */
function growFern(rng: Rng, parts: BorderPart[]): { height: number; width: number } {
  const fronds = 5 + Math.floor(rng() * 2);
  let maxX = 0.3;
  let maxY = 0.35;
  for (let i = 0; i < fronds; i += 1) {
    const t = fronds === 1 ? 0.5 : i / (fronds - 1);
    const dir = (t - 0.5) * 2;
    const len = (0.55 + rng() * 0.25) * (1 - Math.abs(dir) * 0.22);
    const foot: Pt = [(rng() - 0.5) * 0.12, 0];
    const ctrl: Pt = [foot[0] + dir * len * 0.3, len * (0.85 + rng() * 0.15)];
    const tip: Pt = [foot[0] + dir * len * (0.62 + rng() * 0.18), len * (0.7 + rng() * 0.16)];
    const pts: Pt[] = [];
    for (let k = 0; k <= 5; k += 1) {
      const u = k / 5;
      const a = (1 - u) * (1 - u);
      const b = 2 * (1 - u) * u;
      const c = u * u;
      pts.push([a * foot[0] + b * ctrl[0] + c * tip[0], a * foot[1] + b * ctrl[1] + c * tip[1]]);
    }
    parts.push(stemPart(pts, 0.008, 0.5, 0.05 + i * 0.03));
    maxX = Math.max(maxX, Math.abs(tip[0]) + 0.12);
    maxY = Math.max(maxY, ctrl[1]);
    const pairs = 6;
    for (let j = 0; j < pairs; j += 1) {
      const at = 0.16 + (j / (pairs - 1)) * 0.78;
      const p = pointOn(pts, at);
      const llen = 0.14 * (0.45 + Math.sin(Math.PI * Math.min(1, at * 1.15)) * 0.75) * (0.85 + rng() * 0.3);
      for (const side of [-1, 1] as const) {
        parts.push(
          leafPart(
            p,
            [p[0] + side * llen * 0.82, p[1] + llen * 0.38],
            0.03 + rng() * 0.012,
            side * 0.02,
            0.5 + rng() * 0.2,
            0.24 + at * 0.42,
          ),
        );
      }
    }
  }
  parts.push({ type: "wash", x: 0, y: 0.012, rx: 0.24, ry: 0.05, alpha: 0.02, order: 0 });
  return { height: maxY + 0.1, width: maxX * 2 };
}

/** Low clover: flat creeping stems close to the soil, trefoil leaves at the nodes, the odd round head. */
function growClover(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const runners = 3 + Math.floor(rng() * 2);
  let maxX = 0.3;
  for (let rI = 0; rI < runners; rI += 1) {
    const dir = rI % 2 === 0 ? -1 : 1;
    const reach = (0.3 + rng() * 0.16) * (rI === 0 ? 1 : 0.78);
    const wavePhase = rng() * Math.PI * 2;
    const pts: Pt[] = [];
    for (let i = 0; i <= 6; i += 1) {
      const t = i / 6;
      pts.push([dir * reach * t, Math.sin(t * Math.PI * 2 + wavePhase) * 0.018 * t + t * t * 0.03]);
    }
    parts.push(stemPart(pts, 0.008, 0.48, 0.08 + rI * 0.05));
    maxX = Math.max(maxX, reach + 0.14);
    for (const at of [0.35, 0.72]) {
      const p = pointOn(pts, at * (0.9 + rng() * 0.12));
      const s = 1.1 + rng() * 0.35;
      // two wide-spaced trefoils per runner, leaflets narrow and lifted:
      // crowded fat leaflets here read as one dark strip along the soil
      const offs: Array<[number, number]> = [
        [-0.085 * s, 0.09 * s],
        [0.085 * s, 0.09 * s],
        [0, 0.155 * s],
      ];
      for (const [dx, dy] of offs) {
        parts.push(
          leafPart(p, [p[0] + dx, p[1] + dy], 0.042 + rng() * 0.012, dx * 0.2, 0.42 + rng() * 0.15, 0.3 + at * 0.3),
        );
      }
    }
    if (rI < 2 && (accent || rng() < 0.65)) {
      const base = pointOn(pts, 0.45 + rI * 0.2);
      const hx = base[0] + dir * 0.04;
      const hy = base[1] + 0.18 + rng() * 0.04;
      parts.push(stemPart([base, [hx, hy - 0.04], [hx, hy]], 0.006, 0.46, 0.5 + rI * 0.06));
      for (let dI = 0; dI < 5; dI += 1) {
        const a = (dI / 5) * Math.PI * 2 + rng() * 0.4;
        parts.push({
          type: "dot",
          x: hx + Math.cos(a) * 0.021,
          y: hy + Math.sin(a) * 0.018,
          r: 0.011 + rng() * 0.004,
          alpha: 0.72,
          accent: accent && rI === 0 && dI === 0,
          order: 0.72,
        });
      }
      parts.push({ type: "dot", x: hx, y: hy, r: 0.013, alpha: 0.75, accent: false, order: 0.78 });
    }
  }
  parts.push({ type: "wash", x: 0, y: 0.01, rx: maxX * 0.85, ry: 0.04, alpha: 0.018, order: 0 });
  return { height: 0.36, width: maxX * 2 };
}

/** Wild oats: tall thin stems carrying a loose panicle of hanging oat grains. */
function growOats(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const stems = 3 + Math.floor(rng() * 2);
  let maxX = 0.3;
  let maxY = 0.9;
  for (let i = 0; i < stems; i += 1) {
    const hgt = 0.9 + rng() * 0.22;
    const lean = (rng() - 0.5) * 0.24;
    const bx = (rng() - 0.5) * 0.22;
    const raw = curvedStem(rng, lean, hgt, rng() * 6.3, 6);
    const pts = raw.map((p, k, arr): Pt => [p[0] + bx * (1 - k / (arr.length - 1)), p[1]]);
    parts.push(stemPart(pts, 0.009, 0.5, 0.05 + i * 0.03));
    maxY = Math.max(maxY, hgt);
    // two basal blades for company
    for (let bI = 0; bI < 2; bI += 1) {
      const side = bI === 0 ? -1 : 1;
      const blen = 0.2 + rng() * 0.1;
      parts.push({
        type: "blade",
        base: [bx + side * 0.02, 0.01],
        tip: [bx + side * blen * 0.7, blen * 0.6],
        width: 0.02,
        curve: side * 0.04,
        alpha: 0.4 + rng() * 0.14,
        order: 0.2 + bI * 0.06,
      });
    }
    const branches = 3 + Math.floor(rng() * 2);
    for (let bI = 0; bI < branches; bI += 1) {
      const at = 0.52 + (bI / Math.max(1, branches - 1)) * 0.42;
      const p = pointOn(pts, at);
      const side = bI % 2 === 0 ? -1 : 1;
      const blen = (0.2 + rng() * 0.12) * (1 - Math.abs(at - 0.72) * 0.5);
      const end: Pt = [p[0] + side * blen * 0.85, p[1] + blen * 0.5];
      const mid: Pt = [p[0] + side * blen * 0.45, p[1] + blen * 0.42];
      parts.push(stemPart([p, mid, end], 0.006, 0.46, 0.34 + bI * 0.03));
      maxX = Math.max(maxX, Math.abs(end[0]) + 0.08);
      maxY = Math.max(maxY, end[1]);
      // hanging grains: a tapered leaf shape drooping from the branch
      // end (tipped with one sharp dot) and a smaller one midway
      for (const [gp, gr, dotted] of [[end, 1, true], [mid, 0.8, false]] as Array<[Pt, number, boolean]>) {
        parts.push(
          leafPart(
            [gp[0], gp[1]],
            [gp[0] + side * 0.014 * gr, gp[1] - 0.058 * gr],
            0.03 * gr,
            side * 0.012,
            0.55,
            0.58 + bI * 0.03,
          ),
        );
        if (dotted) {
          parts.push({
            type: "dot",
            x: gp[0],
            y: gp[1] - 0.055 * gr,
            r: 0.01 * gr,
            alpha: 0.7,
            accent: accent && i === 0 && bI === 0,
            order: 0.8,
          });
        }
      }
    }
  }
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.2, ry: 0.05, alpha: 0.02, order: 0 });
  return { height: maxY + 0.08, width: maxX * 2 };
}

/** A dandelion clock: one stem, jagged basal leaves, a halo of hairlines each ending in a single seed. */
function growClock(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const lean = (rng() - 0.5) * 0.18;
  const stemH = 0.62 + rng() * 0.12;
  const pts = curvedStem(rng, lean, stemH, rng() * 6.3, 6);
  parts.push(stemPart(pts, 0.009, 0.5, 0.05));
  const basal = 3 + Math.floor(rng() * 2);
  for (let i = 0; i < basal; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const len = 0.24 + rng() * 0.12;
    parts.push({
      type: "blade",
      base: [side * 0.02, 0.01],
      tip: [side * len * (0.75 + rng() * 0.3), len * (0.35 + rng() * 0.2)],
      width: 0.03 + rng() * 0.014,
      curve: side * 0.05,
      alpha: 0.38 + rng() * 0.14,
      order: 0.18 + i * 0.05,
    });
  }
  const cx = lean;
  const cy = stemH + 0.12;
  const radius = 0.16 + rng() * 0.045;
  const rays = 22 + Math.floor(rng() * 6);
  for (let i = 0; i < rays; i += 1) {
    const a = (i / rays) * Math.PI * 2 + rng() * 0.12;
    const rr = radius * (0.85 + rng() * 0.3);
    const ex = cx + Math.cos(a) * rr;
    const ey = cy + Math.sin(a) * rr * 0.86;
    parts.push(stemPart([[cx, cy], [(cx + ex) / 2, (cy + ey) / 2], [ex, ey]], 0.0045, 0.4, 0.62));
    parts.push({
      type: "dot",
      x: ex,
      y: ey,
      r: 0.009 + rng() * 0.004,
      alpha: 0.8,
      accent: false,
      order: 0.8,
    });
  }
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2 + 0.3 + rng() * 0.2;
    const rr = radius * 0.52;
    parts.push({
      type: "dot",
      x: cx + Math.cos(a) * rr,
      y: cy + Math.sin(a) * rr * 0.86,
      r: 0.012 + rng() * 0.004,
      alpha: 0.6,
      accent: false,
      order: 0.74,
    });
  }
  parts.push({ type: "dot", x: cx, y: cy, r: 0.018, alpha: 0.85, accent: accent, order: 0.9 });
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.15, ry: 0.045, alpha: 0.02, order: 0 });
  return { height: cy + radius * 0.86 + 0.05, width: radius * 2 + 0.4 };
}

export type GrowOptions = {
  occurrence?: number;
  forceSpecies?: BorderSpecies;
  /** fully matured (garden-v2): a few more leaves than the young plant */
  mature?: boolean;
};

export function growBorderPlant(rawWord: string, opts: GrowOptions = {}): GrownBorderPlant {
  const features = wordFeatures(rawWord);
  const species = opts.forceSpecies ?? speciesForWord(rawWord);
  const occurrence = opts.occurrence ?? 0;
  const seed = (seedFromString(`${features.clean || rawWord}#${occurrence}`) ^ (occurrence * 2654435761)) >>> 0;
  const rng = mulberry32(seed);
  const punct = features.punct;
  const accentRoll = seedFromString(`${features.clean}|accent`) % 100;
  const accent =
    (punct.includes("?") && accentRoll < 28) ||
    (punct.includes("…") && accentRoll < 22) ||
    ((punct.includes(".") || punct.includes("!")) && accentRoll < 14);
  const parts: BorderPart[] = [];
  let size: { height: number; width: number };
  switch (species) {
    case "bush":
      size = growBush(rng, parts, accent);
      break;
    case "reed":
      size = growReed(rng, parts, seedFromString(features.clean) % 100 < 45);
      break;
    case "grass":
      size = growGrass(rng, parts);
      break;
    case "creeper":
      size = growCreeper(rng, parts, accent);
      break;
    case "tree":
      size = growTree(rng, parts, accent);
      break;
    case "vine":
      size = growVine(rng, parts, accent);
      break;
    case "flower":
      size = growFlower(rng, parts, accent);
      break;
    case "herb":
      size = growHerb(features.clean || rawWord.trim(), occurrence, parts, accent);
      break;
    case "umbel":
      size = growUmbel(rng, parts, accent, features.len);
      break;
    case "seedhead":
      size = growSeedheadDisc(rng, parts, features.len, accent);
      break;
    case "fern":
      size = growFern(rng, parts);
      break;
    case "clover":
      size = growClover(rng, parts, accent);
      break;
    case "oats":
      size = growOats(rng, parts, accent);
      break;
    case "clock":
      size = growClock(rng, parts, accent);
      break;
  }
  if (opts.mature === true) {
    // A minute on, the plant has leafed out further: extra leaves low
    // on the plant plus a seed or two, all late in the growth order so
    // the young plant never shows them.
    const extraLeaves = 5 + Math.floor(rng() * 4);
    for (let i = 0; i < extraLeaves; i += 1) {
      const bx = (rng() - 0.5) * size.width * 0.42;
      const by = 0.06 + rng() * size.height * 0.42;
      const side = rng() < 0.5 ? -1 : 1;
      const len = 0.12 + rng() * 0.1;
      parts.push(
        leafPart(
          [bx, by],
          [bx + side * len * 0.85, by + len * 0.55],
          0.038 + rng() * 0.028,
          side * 0.03,
          0.3 + rng() * 0.2,
          0.8 + rng() * 0.12,
        ),
      );
    }
    const extraDots = 1 + Math.floor(rng() * 2);
    for (let i = 0; i < extraDots; i += 1) {
      parts.push({
        type: "dot",
        x: (rng() - 0.5) * size.width * 0.4,
        y: size.height * (0.45 + rng() * 0.4),
        r: 0.011 + rng() * 0.007,
        alpha: 0.5,
        accent: false,
        order: 0.9,
      });
    }
  }
  parts.sort((a, b) => a.order - b.order);
  return {
    species,
    word: features.clean || rawWord.trim(),
    punct,
    height: size.height,
    width: size.width,
    layer: layerOf(species),
    accent,
    parts,
  };
}

export type BorderSlot = {
  token: string;
  plant: GrownBorderPlant;
  occurrence: number;
  /** centre x in height units along the border ground line */
  x: number;
  /** -1 back, 0 mid, 1 front: draw back first, nudge its base up */
  depth: number;
};

/**
 * A sentence laid out as a border: words keep their order along the
 * ground, tall species step back, low ones come forward, and runs of
 * one species sit tight like a drift of that plant. A repeated word
 * keeps its species and varies in detail by occurrence.
 */
export function borderForSentence(text: string): BorderSlot[] {
  const tokens = text.trim().split(/\s+/).filter((t) => t.length > 0);
  const seen = new Map<string, number>();
  const slots: BorderSlot[] = [];
  let cursor = 0;
  let prevSpecies: BorderSpecies | null = null;
  for (const token of tokens) {
    const key = wordFeatures(token).clean || token;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    const plant = growBorderPlant(token, { occurrence });
    const sameRun = prevSpecies === plant.species;
    cursor += sameRun ? 0.1 : 0.24;
    const x = cursor + plant.width / 2;
    cursor = x + plant.width / 2;
    prevSpecies = plant.species;
    slots.push({
      token,
      plant,
      occurrence,
      x,
      depth: plant.layer === "back" ? -1 : plant.layer === "front" ? 1 : 0,
    });
  }
  return slots;
}


