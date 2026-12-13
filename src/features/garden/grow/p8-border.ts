// p8 — a planted border. Every word grows a species-sized plant:
// rounded bushes, tall thin reeds, fine grasses, creepers, small
// trees, climbing vines, and the odd flower. The word chooses the
// species (length, vowels, endings, punctuation); a seeded rng from
// the word itself grows the details, so the same word always grows
// the same plant and a sentence reads as a border a gardener laid
// out: tall toward the back, low at the front, in groups, with
// repetition varied by occurrence.
//
// Coordinates are height units: the base sits at (0, 0), up is +y,
// and a nominal full height is about 1. `order` is growth order
// 0..1 — stems first, leaves after, fruit and flowers last.
import { mulberry32, seedFromString } from "../plants";

export type BorderSpecies =
  | "bush"
  | "reed"
  | "grass"
  | "creeper"
  | "tree"
  | "vine"
  | "flower";

export type Pt = [number, number];

export type BorderPart =
  | { type: "stem"; points: Pt[]; w: number; alpha: number; order: number }
  | { type: "leaf"; base: Pt; tip: Pt; width: number; curve: number; alpha: number; order: number }
  | { type: "blade"; base: Pt; tip: Pt; width: number; curve: number; alpha: number; order: number }
  | { type: "petal"; cx: number; cy: number; angle: number; len: number; wid: number; alpha: number; order: number }
  | { type: "bud"; cx: number; cy: number; rx: number; ry: number; lean: number; alpha: number; order: number }
  | { type: "bell"; cx: number; cy: number; r: number; alpha: number; order: number }
  | { type: "dot"; x: number; y: number; r: number; alpha: number; seal: boolean; order: number }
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
  if (f.len >= 9 || (f.len >= 8 && f.endingLong)) {
    // long words full of tall letters stand like reeds; the rest branch out
    if (f.ascenders >= 4) return "reed";
    return hash < 28 ? "reed" : "tree";
  }
  if (f.endingLong && f.len >= 7) {
    return "tree";
  }
  if (f.len <= 2) {
    // a lone vowel creeps along the ground; a lone consonant stands as grass
    if (f.vowels > 0 && f.vowels >= f.len - f.vowels) return "creeper";
    return hash < 55 ? "grass" : "creeper";
  }
  if (f.len === 3) {
    if (f.descenders > 0) return "grass";
    return hash < 50 ? "grass" : "creeper";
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
  if (f.len >= 7) {
    return hash < 50 ? "bush" : "tree";
  }
  return hash < 40 ? "bush" : hash < 75 ? "grass" : "reed";
}

function layerOf(species: BorderSpecies): GrownBorderPlant["layer"] {
  if (species === "tree" || species === "reed" || species === "vine") return "back";
  if (species === "creeper" || species === "grass") return "front";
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
  const stems = 3 + Math.floor(rng() * 3);
  const domeH = 0.46 + rng() * 0.12;
  const domeW = 0.52 + rng() * 0.14;
  const domeTips: Pt[] = [];
  for (let i = 0; i < stems; i += 1) {
    const t = stems === 1 ? 0.5 : i / (stems - 1);
    const tip: Pt = [(t - 0.5) * domeW * 2 * 0.82, domeH * (0.72 + Math.sin(t * Math.PI) * 0.38 + (rng() - 0.5) * 0.08)];
    domeTips.push(tip);
    parts.push(stemPart(curvedStem(rng, tip[0], tip[1], rng() * 6.3, 4), 0.014, 0.68, 0.05 + i * 0.03));
  }
  const leaves = 40 + Math.floor(rng() * 14);
  for (let i = 0; i < leaves; i += 1) {
    const a = rng() * Math.PI * 2;
    const rr = Math.sqrt(rng());
    const cx = Math.cos(a) * domeW * rr;
    const cy = domeH * 0.78 + Math.sin(a) * domeH * 0.42 * rr;
    if (cy < 0.08) continue;
    const out = a + (rng() - 0.5) * 0.7;
    const len = 0.12 + rng() * 0.09;
    const tip: Pt = [cx + Math.cos(out) * len, cy + Math.sin(out) * len * 0.9];
    parts.push(
      leafPart([cx, cy], tip, 0.065 + rng() * 0.045, (rng() - 0.5) * 0.05, 0.62 + rng() * 0.33, 0.25 + rr * 0.4 + rng() * 0.1),
    );
  }
  const berries = accent ? 3 : rng() < 0.3 ? 2 : 0;
  for (let i = 0; i < berries; i += 1) {
    const a = rng() * Math.PI;
    parts.push({
      type: "dot",
      x: Math.cos(a) * domeW * 0.85,
      y: domeH * 0.8 + Math.sin(a) * domeH * 0.4,
      r: 0.022 + rng() * 0.012,
      alpha: 0.9,
      seal: accent && i === 0,
      order: 0.8,
    });
  }
  parts.push({ type: "wash", x: 0, y: 0.015, rx: domeW * 1.05, ry: 0.09, alpha: 0.05, order: 0 });
  return { height: domeH + 0.18, width: domeW * 2 + 0.24 };
}

function growReed(rng: Rng, parts: BorderPart[], foxglove: boolean): { height: number; width: number } {
  const stems = 3 + Math.floor(rng() * 3);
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
    parts.push(stemPart(pts, 0.021, 0.88, 0.05 + i * 0.04));
    maxX = Math.max(maxX, Math.abs(tip[0]) + 0.16);
    // long thin leaves spiralling up the stem
    const leafPairs = 3;
    for (let j = 0; j < leafPairs; j += 1) {
      const at = 0.25 + j * 0.22 + rng() * 0.06;
      const p = pointOn(pts, at);
      const side = j % 2 === 0 ? -1 : 1;
      const len = hgt * (0.3 - j * 0.05) * (0.8 + rng() * 0.4);
      parts.push({
        type: "blade",
        base: p,
        tip: [p[0] + side * len * 0.55, p[1] + len * 0.75],
        width: 0.027,
        curve: side * 0.05,
        alpha: 0.68 + rng() * 0.27,
        order: 0.3 + j * 0.12,
      });
    }
    if (foxglove) {
      const bells = 4 + Math.floor(rng() * 3);
      for (let bI = 0; bI < bells; bI += 1) {
        const at = 0.62 + (bI / bells) * 0.36;
        const p = pointOn(pts, at);
        const side = bI % 2 === 0 ? -1 : 1;
        parts.push({
          type: "bell",
          cx: p[0] + side * 0.045,
          cy: p[1] - 0.02,
          r: 0.041 * (1 - bI / (bells + 2)),
          alpha: 0.55 + rng() * 0.3,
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
        parts.push(stemPart([tip, [tip[0] + Math.sin(spread) * len * 0.4, tip[1] + len * 0.5], [ex, ey]], 0.008, 0.6, 0.75));
        parts.push({ type: "dot", x: ex, y: ey, r: 0.016 + rng() * 0.008, alpha: 0.85, seal: false, order: 0.85 });
      }
    }
  }
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.26, ry: 0.07, alpha: 0.05, order: 0 });
  return { height: baseH * 1.12, width: maxX * 2 };
}

function growGrass(rng: Rng, parts: BorderPart[]): { height: number; width: number } {
  const blades = 9 + Math.floor(rng() * 5);
  let maxH = 0.4;
  for (let i = 0; i < blades; i += 1) {
    const t = blades === 1 ? 0.5 : i / (blades - 1);
    const spread = (t - 0.5) * 2;
    const len = 0.44 + rng() * 0.36;
    const tip: Pt = [spread * 0.3 + (rng() - 0.5) * 0.08, len];
    maxH = Math.max(maxH, len);
    parts.push({
      type: "blade",
      base: [spread * 0.05, 0],
      tip,
      width: 0.022 + rng() * 0.014,
      curve: spread * 0.09 + (rng() - 0.5) * 0.05,
      alpha: 0.66 + rng() * 0.3,
      order: 0.08 + Math.abs(spread) * 0.15 + rng() * 0.1,
    });
  }
  parts.push({ type: "wash", x: 0, y: 0.012, rx: 0.24, ry: 0.06, alpha: 0.045, order: 0 });
  return { height: maxH + 0.05, width: 0.72 };
}

function growCreeper(rng: Rng, parts: BorderPart[]): { height: number; width: number } {
  const runners = 3 + Math.floor(rng() * 2);
  let maxX = 0.3;
  for (let rI = 0; rI < runners; rI += 1) {
    const dir = rI % 2 === 0 ? -1 : 1;
    const reach = (0.34 + rng() * 0.22) * (rI === 0 ? 1 : 0.75);
    const pts: Pt[] = [];
    const nodes = 5;
    for (let i = 0; i <= nodes; i += 1) {
      const t = i / nodes;
      pts.push([dir * reach * t, Math.sin(t * Math.PI * (1.2 + rng() * 0.3)) * 0.035 * t + t * 0.05]);
    }
    parts.push(stemPart(pts, 0.018, 0.78, 0.08 + rI * 0.06));
    maxX = Math.max(maxX, Math.abs(reach) + 0.1);
    const leaves = 3 + Math.floor(rng() * 2);
    for (let lI = 0; lI < leaves; lI += 1) {
      const p = pointOn(pts, 0.25 + (lI / leaves) * 0.7);
      const out = (rng() - 0.5) * 1.0 + (dir > 0 ? 0.95 : Math.PI - 0.95);
      const len = 0.13 + rng() * 0.09;
      parts.push(
        leafPart(p, [p[0] + Math.cos(out) * len, p[1] + Math.abs(Math.sin(out)) * len * 0.8 + 0.02], 0.066, (rng() - 0.5) * 0.04, 0.6 + rng() * 0.3, 0.3 + lI * 0.1),
      );
    }
    // a curling tendril at the runner's end
    const end = pts[pts.length - 1] as Pt;
    const curl: Pt[] = [];
    for (let i = 0; i <= 6; i += 1) {
      const a = (i / 6) * Math.PI * 3.2;
      const rr = 0.05 * (1 - i / 9);
      curl.push([end[0] + Math.cos(a) * rr + dir * i * 0.008, end[1] + Math.sin(a) * rr + 0.03]);
    }
    parts.push(stemPart(curl, 0.008, 0.65, 0.75));
  }
  parts.push({ type: "wash", x: 0, y: 0.012, rx: maxX, ry: 0.05, alpha: 0.04, order: 0 });
  return { height: 0.3, width: maxX * 2 };
}

function growTree(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const trunkH = 0.42 + rng() * 0.14;
  const lean = (rng() - 0.5) * 0.16;
  const trunk = curvedStem(rng, lean, trunkH, rng() * 6.3, 5);
  parts.push(stemPart(trunk, 0.05, 0.9, 0.04));
  const fork = pointOn(trunk, 0.82);
  const branches = 3 + Math.floor(rng() * 2);
  const canopyH = trunkH + 0.34 + rng() * 0.12;
  let maxX = 0.3;
  for (let i = 0; i < branches; i += 1) {
    const t = branches === 1 ? 0.5 : i / (branches - 1);
    const tip: Pt = [lean + (t - 0.5) * 0.78 + (rng() - 0.5) * 0.08, canopyH * (0.82 + Math.sin(t * Math.PI) * 0.22 + (rng() - 0.5) * 0.08)];
    const pts: Pt[] = [fork, [(fork[0] + tip[0]) / 2 + (rng() - 0.5) * 0.06, (fork[1] + tip[1]) / 2], tip];
    parts.push(stemPart(pts, 0.027, 0.88, 0.18 + i * 0.05));
    maxX = Math.max(maxX, Math.abs(tip[0]) + 0.2);
    const cluster = 14 + Math.floor(rng() * 7);
    for (let j = 0; j < cluster; j += 1) {
      const a = rng() * Math.PI * 2;
      const rr = Math.sqrt(rng()) * 0.2;
      const cx = tip[0] + Math.cos(a) * rr;
      const cy = tip[1] + Math.sin(a) * rr * 0.8;
      const len = 0.13 + rng() * 0.1;
      const out = a + (rng() - 0.5) * 0.8;
      parts.push(
        leafPart([cx, cy], [cx + Math.cos(out) * len, cy + Math.sin(out) * len], 0.055 + rng() * 0.035, (rng() - 0.5) * 0.04, 0.6 + rng() * 0.35, 0.38 + rng() * 0.35),
      );
    }
    if (rng() < 0.5) {
      parts.push({ type: "dot", x: tip[0] + (rng() - 0.5) * 0.16, y: tip[1] + (rng() - 0.5) * 0.1, r: 0.018, alpha: 0.85, seal: accent, order: 0.85 });
    }
  }
  parts.push({ type: "wash", x: lean * 0.5, y: 0.015, rx: maxX * 0.8, ry: 0.07, alpha: 0.05, order: 0 });
  return { height: canopyH + 0.14, width: maxX * 2 };
}

function growVine(rng: Rng, parts: BorderPart[]): { height: number; width: number } {
  const hgt = 0.88 + rng() * 0.2;
  const wander = 0.1 + rng() * 0.08;
  const pts: Pt[] = [];
  const nodes = 9;
  for (let i = 0; i <= nodes; i += 1) {
    const t = i / nodes;
    pts.push([Math.sin(t * Math.PI * 2.4 + rng() * 0.4) * wander * t, hgt * t]);
  }
  parts.push(stemPart(pts, 0.018, 0.85, 0.05));
  let maxX = 0.24;
  const leafCount = 5 + Math.floor(rng() * 3);
  for (let i = 0; i < leafCount; i += 1) {
    const at = 0.18 + (i / leafCount) * 0.76;
    const p = pointOn(pts, at);
    const side = i % 2 === 0 ? -1 : 1;
    const len = 0.18 + rng() * 0.1;
    parts.push(
      leafPart(p, [p[0] + side * len * 0.85, p[1] + len * 0.45], 0.09 + rng() * 0.04, side * 0.03, 0.62 + rng() * 0.33, 0.25 + i * 0.07),
    );
    maxX = Math.max(maxX, Math.abs(p[0]) + len);
    if (i % 3 === 1) {
      const curl: Pt[] = [];
      for (let j = 0; j <= 6; j += 1) {
        const a = (j / 6) * Math.PI * 3;
        const rr = 0.045 * (1 - j / 9);
        curl.push([p[0] - side * 0.03 + Math.cos(a) * rr, p[1] + 0.05 + Math.sin(a) * rr]);
      }
      parts.push(stemPart(curl, 0.008, 0.65, 0.55 + i * 0.05));
    }
  }
  const tip = pts[pts.length - 1] as Pt;
  const tipCurl: Pt[] = [];
  for (let j = 0; j <= 6; j += 1) {
    const a = (j / 6) * Math.PI * 3.4;
    const rr = 0.05 * (1 - j / 10);
    tipCurl.push([tip[0] + Math.cos(a) * rr, tip[1] + 0.04 + Math.sin(a) * rr]);
  }
  parts.push(stemPart(tipCurl, 0.009, 0.7, 0.8));
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.22, ry: 0.06, alpha: 0.05, order: 0 });
  return { height: hgt + 0.1, width: maxX * 2 };
}

function growFlower(rng: Rng, parts: BorderPart[], accent: boolean): { height: number; width: number } {
  const hgt = 0.78 + rng() * 0.14;
  const lean = (rng() - 0.5) * 0.2;
  const pts = curvedStem(rng, lean, hgt, rng() * 6.3, 6);
  parts.push(stemPart(pts, 0.016, 0.85, 0.05));
  const basal = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < basal; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const len = 0.22 + rng() * 0.12;
    parts.push({
      type: "blade",
      base: [side * 0.02, 0.01],
      tip: [side * len * 0.8, len * 0.62],
      width: 0.035,
      curve: side * 0.04,
      alpha: 0.6 + rng() * 0.2,
      order: 0.2 + i * 0.08,
    });
  }
  const mid = pointOn(pts, 0.45);
  const midSide = rng() < 0.5 ? -1 : 1;
  parts.push(
    leafPart(mid, [mid[0] + midSide * 0.16, mid[1] + 0.1], 0.05, midSide * 0.03, 0.65, 0.35),
  );
  const cx = lean;
  const cy = hgt + 0.05;
  parts.push({ type: "bud", cx, cy: cy - 0.02, rx: 0.066, ry: 0.115, lean: lean * 0.4, alpha: 0.75, order: 0.62 });
  const petals = rng() < 0.5 ? 5 : 6;
  for (let i = 0; i < petals; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / petals + (rng() - 0.5) * 0.25;
    const len = 0.155 + rng() * 0.05;
    parts.push({ type: "petal", cx, cy, angle, len, wid: len * 0.42, alpha: 0.44 + rng() * 0.14, order: 0.72 });
  }
  parts.push({ type: "dot", x: cx, y: cy, r: 0.028, alpha: 0.92, seal: accent, order: 0.9 });
  parts.push({ type: "wash", x: 0, y: 0.015, rx: 0.18, ry: 0.05, alpha: 0.045, order: 0 });
  return { height: hgt + 0.2, width: 0.56 };
}

export type GrowOptions = {
  occurrence?: number;
  forceSpecies?: BorderSpecies;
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
      size = growCreeper(rng, parts);
      break;
    case "tree":
      size = growTree(rng, parts, accent);
      break;
    case "vine":
      size = growVine(rng, parts);
      break;
    case "flower":
      size = growFlower(rng, parts, accent);
      break;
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


