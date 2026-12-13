// Letters as an L-system grammar: the word is the program, a turtle
// draws the plant. Every letter rewrites to a small production over a
// fixed alphabet (F/f/G steps, +/- turns, [ ] branch push/pop, * a
// node joint, L/l/d leaves, B a branch bud, v a droop, T the
// terminal). Consonants extend and bend the stem — hard ones take
// long angular steps between sharp kinks, soft ones take paired
// short steps that curve. Vowels branch: a/o wide with a broad leaf
// opposite, e/i narrow, u droops. A doubled letter thickens the
// node into a joint with a whorl of leaves. The last letter (or the
// closing punctuation) decides the terminal: leaf, bud, flower or
// seed head. Word length is the iteration count along the stem,
// capped; branch nesting is capped at depth 2. All randomness comes
// from mulberry32 seeded by the word hash (plus a caller variant,
// e.g. sentence position, for sibling plants of one word).
// Pure and deterministic: same word, same geometry, every visit.
import { mulberry32, seedFromString } from "../plants";

export type TerminalKind = "leaf" | "bud" | "flower" | "seedhead";

export type LSegment = {
  x1: number; y1: number; x2: number; y2: number;
  cx: number; cy: number;
  w1: number; w2: number;
  order: number;
  birth: number;
  path: number;
};

export type LLeaf = {
  x: number; y: number;
  angle: number;
  len: number; wid: number;
  curve: number;
  alpha: number;
  birth: number;
  narrow: boolean;
  droop: boolean;
};

export type LNode = { x: number; y: number; r: number; birth: number };

export type LBudTip = {
  x: number; y: number; angle: number; size: number; birth: number;
};

export type LPetal = { angle: number; lenF: number; widF: number; phase: number };

export type LSeed = {
  angleOff: number; len: number; dotR: number;
  extra: { t: number; r: number }[];
};

export type LTerminal = {
  kind: TerminalKind;
  x: number; y: number;
  angle: number;
  size: number;
  birth: number;
  nodding: boolean;
  petals: LPetal[];
  seeds: LSeed[];
};

export type LPlant = {
  /** the seed word, normalised (lowercase, trimmed) */
  word: string;
  seed: number;
  /** the production string the turtle read */
  production: string;
  form: "single-leaf" | "sprout" | "stem";
  segments: LSegment[];
  leaves: LLeaf[];
  nodes: LNode[];
  buds: LBudTip[];
  terminal: LTerminal | null;
  /** seed-husk pebble at the foot of very short words */
  pebble: { x: number; y: number; rx: number; ry: number; rot: number } | null;
  /** normalised geometry: y up, ground line at baseY, centre x at baseX */
  height: number;
  width: number;
  baseX: number;
  baseY: number;
  footX: number;
  letterCount: number;
};

type LetterClass =
  | "hard" | "soft" | "vowelA" | "vowelO" | "vowelE" | "vowelI" | "vowelU" | "vowelY" | "other";

const TURN = (11 * Math.PI) / 180;
const STEP = 0.19;
const BASE_W = 0.085;
const UP = Math.PI / 2;

export function normalizeSeedWord(word: string): string {
  return word.trim().toLowerCase().slice(0, 28);
}

function fold(ch: string): string {
  return ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isVowelFold(f: string): boolean {
  return f === "a" || f === "e" || f === "i" || f === "o" || f === "u";
}

export function letterClass(rawCh: string, norm: string, index: number): LetterClass {
  const f = fold(rawCh);
  if (f.length !== 1 || f < "a" || f > "z") {
    return /[\p{L}\p{N}]/u.test(rawCh) ? "other" : "other";
  }
  if (f === "a") return "vowelA";
  if (f === "o") return "vowelO";
  if (f === "e") return "vowelE";
  if (f === "i") return "vowelI";
  if (f === "u") return "vowelU";
  if (f === "y") {
    const prev = index > 0 ? fold(norm[index - 1] ?? "") : "";
    return prev >= "a" && prev <= "z" && !isVowelFold(prev) ? "vowelY" : "soft";
  }
  if (f === "c") {
    const next = index + 1 < norm.length ? fold(norm[index + 1] ?? "") : "";
    return next === "e" || next === "i" || next === "y" ? "soft" : "hard";
  }
  if ("bdgkptxjq".includes(f)) return "hard";
  return "soft";
}

function rep(ch: string, n: number): string {
  return ch.repeat(Math.max(0, n));
}

function structCoin(word: string, tag: string): number {
  return (seedFromString(`${word}#${tag}`) % 1000) / 1000;
}

const VOWEL_TURNS: Record<string, number> = {
  vowelA: 5, vowelO: 4, vowelE: 3, vowelI: 2, vowelU: 7, vowelY: 3,
};

/** Build the production string for a word. Exported for tests and notes. */
export function productionForWord(input: string): string {
  const word = normalizeSeedWord(input);
  if (word === "") return "*[++++L]f[---l]fT";
  const chars = [...word];
  const folded = chars.map(fold);
  const letterIdx = chars
    .map((c, i) => (letterClass(c, word, i) === "other" && !/[\p{L}\p{N}]/u.test(c) ? -1 : i))
    .filter((i) => i >= 0);
  const lettersOnly = letterIdx.length;
  const punct = /[.!?,;:…—]$/.test(word) ? (word[word.length - 1] as string) : "";
  const lastLetterIdx = letterIdx.length > 0 ? letterIdx[letterIdx.length - 1] : -1;

  // One-letter words get a hand-tuned miniature, not the full grammar.
  if (lettersOnly === 1 && lastLetterIdx >= 0) {
    const ch = chars[lastLetterIdx] as string;
    const cls = letterClass(ch, word, lastLetterIdx as number);
    const side = structCoin(word, "side") < 0.5 ? "+" : "-";
    const opp = side === "+" ? "-" : "+";
    let body = "";
    if (cls === "vowelI") body = `*ff${side}${side}L`;
    else if (cls === "vowelU") body = `*[${rep(side, 6)}d]fff${rep(side, 1)}f`;
    else if (cls === "vowelA" || cls === "vowelO") body = `*[${rep(side, 4)}L]fff[${rep(opp, 3)}l]f`;
    else if (cls === "vowelE" || cls === "vowelY") body = `*[${rep(side, 3)}l]ff[${rep(opp, 2)}l]f`;
    else if (cls === "hard") body = `*${rep(side, 3)}G${rep(opp, 2)}f${rep(side, 1)}f`;
    else if (cls === "other") body = `*[${rep(side, 4)}L]f`;
    else body = `*${side}F${side}f${opp}f`;
    return punct === "?" ? `${body}${rep(side, 3)}f${rep(side, 2)}fT` : `${body}T`;
  }
  if (lettersOnly === 0) {
    // Punctuation alone ("?"): a curling hook with a bud.
    return "*[---l]++ff[+l]++fT";
  }

  let out = "*";
  let hardSign = structCoin(word, "side") < 0.5 ? 1 : -1;
  let softDir = -hardSign;
  let branchSide = hardSign;
  let branchIndex = 0;
  let prevFold = "";

  for (let i = 0; i < chars.length; i += 1) {
    const raw = chars[i] as string;
    if (punct !== "" && i === chars.length - 1 && /[.!?,;:…—]/.test(raw)) {
      continue;
    }
    const f = folded[i] as string;
    const cls = letterClass(raw, word, i);
    const isLetter = /[\p{L}\p{N}]/u.test(raw);
    const isDouble = isLetter && f.length === 1 && f >= "a" && f <= "z" && f === prevFold;

    if (raw === "'" || raw === "‘" || raw === "’") {
      out += "*f";
      prevFold = "";
      continue;
    }
    if (raw === "-") {
      out += `${rep(hardSign > 0 ? "+" : "-", 3)}G`;
      hardSign = -hardSign;
      prevFold = "";
      continue;
    }
    if (!isLetter) {
      prevFold = "";
      continue;
    }

    if (cls === "other") {
      const s = branchSide > 0 ? "+" : "-";
      out += `*f[${rep(s, 3)}L]${rep(s, 2)}f`;
      branchSide = -branchSide;
      prevFold = f;
      continue;
    }

    const isVowel = cls.startsWith("vowel");

    if (isDouble && !isVowel) {
      // A doubled consonant: a joint, with a whorl of small leaves.
      const s = softDir > 0 ? "+" : "-";
      out += `*[${rep("+", 4)}l][${rep("-", 4)}l]${s}f`;
      softDir = -softDir;
    } else if (cls === "hard") {
      const strong = "ktxqj".includes(f) || isDouble;
      const s = hardSign > 0 ? "+" : "-";
      if (structCoin(word, `bract${i}`) < 0.38) {
        out += `[${rep(hardSign > 0 ? "-" : "+", 2)}l]`;
      }
      out += `${rep(s, strong ? 3 : 2)}G`;
      if (structCoin(word, `hard${i}`) < 0.45) hardSign = -hardSign;
      softDir = -hardSign;
    } else if (cls === "soft") {
      const s = softDir > 0 ? "+" : "-";
      if (structCoin(word, `leaf${i}`) < 0.5) {
        out += `[${rep(softDir > 0 ? "-" : "+", 3)}l]`;
      }
      out += lettersOnly > 14 ? `${s}f` : `${s}F`;
      if (structCoin(word, `soft${i}`) < 0.15) softDir = -softDir;
    } else {
      // Vowel: branch (with an opposite leaf), then a short main step.
      const side = branchSide;
      const s = side > 0 ? "+" : "-";
      const o = -side > 0 ? "+" : "-";
      const turns = (VOWEL_TURNS[cls] ?? 3) - (i === 0 ? 1 : 0);
      const nextCls =
        i + 1 < chars.length
          ? letterClass(chars[i + 1] as string, word, i + 1)
          : "soft";
      let branch = rep(s, turns);
      if (cls === "vowelU") {
        branch += "FvFv";
      } else if (nextCls === "hard") {
        branch += `F${rep(s, 2)}F`;
      } else if (nextCls.startsWith("vowel") && lettersOnly <= 10 && !isDouble) {
        branch += `F[${rep(o, 2)}l]f`;
      } else {
        branch += lettersOnly > 10 ? "F" : "Ff";
      }
      const tip =
        cls === "vowelU"
          ? "d"
          : cls === "vowelA" || cls === "vowelO"
            ? "L"
            : cls === "vowelE" || cls === "vowelY"
              ? "l"
              : "l";
      const tipBud =
        lettersOnly >= 6 && !isDouble && structCoin(word, `br${branchIndex}`) < 0.16;
      const oppLeaf =
        cls === "vowelA" || cls === "vowelO"
          ? `[${rep(o, 4)}L]`
          : cls === "vowelE" || cls === "vowelY" || cls === "vowelU"
            ? `[${rep(o, 3)}l]`
            : cls === "vowelI"
              ? `[${rep(o, 2)}l]`
              : "";
      out += `${oppLeaf}[${branch}${tipBud ? "B" : tip}]`;
      if (isDouble) out += "*";
      out += "f";
      branchSide = -branchSide;
      branchIndex += 1;
      softDir = branchSide;
    }
    prevFold = f.length === 1 ? f : "";
    void lastLetterIdx;
  }

  if (punct === "?") {
    const s = branchSide > 0 ? "+" : "-";
    out += `${rep(s, 3)}f${rep(s, 3)}f`;
  } else if (punct === "," || punct === ";" || punct === ":") {
    out += "vf";
  }
  out += "T";
  return out;
}

function terminalKindFor(
  word: string,
  rand: () => number,
): { kind: TerminalKind; nodding: boolean } {
  const punct = /[.!?,;:…—]$/.test(word) ? (word[word.length - 1] as string) : "";
  if (punct === "?") return { kind: "bud", nodding: true };
  if (punct === ".") return { kind: "bud", nodding: false };
  if (punct === "!") return rand() < 0.5 ? { kind: "flower", nodding: false } : { kind: "bud", nodding: false };
  if (punct === "…") return { kind: "flower", nodding: false };
  if (punct === "—") return { kind: "seedhead", nodding: false };
  if (punct === "," || punct === ";" || punct === ":") return { kind: "leaf", nodding: true };

  const chars = [...word];
  let lastCls: LetterClass = "soft";
  let count = 0;
  let lastDouble = false;
  let prevFold = "";
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i] as string;
    if (/[\p{L}\p{N}]/u.test(c)) {
      const f = fold(c);
      lastDouble = f.length === 1 && f === prevFold && f >= "a" && f <= "z";
      prevFold = f.length === 1 ? f : "";
      lastCls = letterClass(c, word, i);
      count += 1;
    }
  }
  const finalCls: LetterClass = lastCls;
  if (count <= 1) {
    return finalCls === "hard" ? { kind: "bud", nodding: false } : { kind: "leaf", nodding: finalCls === "vowelU" };
  }
  if (count === 2) {
    return finalCls === "hard" && rand() < 0.3
      ? { kind: "bud", nodding: false }
      : { kind: "leaf", nodding: finalCls === "vowelU" };
  }
  const roll = rand();
  let kind: TerminalKind;
  switch (finalCls) {
    case "vowelA":
    case "vowelO":
      kind = roll < 0.62 ? "flower" : "leaf";
      break;
    case "vowelE":
      kind = roll < 0.45 ? "bud" : roll < 0.8 ? "leaf" : "flower";
      break;
    case "vowelI":
      kind = roll < 0.5 ? "bud" : "leaf";
      break;
    case "vowelU":
      kind = roll < 0.55 ? "bud" : "leaf";
      break;
    case "vowelY":
      kind = roll < 0.5 ? "seedhead" : roll < 0.8 ? "leaf" : "bud";
      break;
    case "hard":
      kind = roll < 0.5 ? "seedhead" : roll < 0.8 ? "bud" : "leaf";
      break;
    default:
      kind = roll < 0.5 ? "leaf" : roll < 0.8 ? "seedhead" : "bud";
  }
  if (lastDouble && kind === "leaf") kind = "bud";
  return { kind, nodding: finalCls === "vowelU" };
}

type TurtleState = {
  x: number; y: number; angle: number;
  order: number; path: number; width: number;
};

export type GrowOptions = {
  /** sibling variation (sentence position, occurrence): micro-jitter only */
  variantSeed?: number;
};

export function growWord(input: string, opts: GrowOptions = {}): LPlant {
  const word = normalizeSeedWord(input);
  const seedWord = word === "" ? "moss" : word;
  const seed = (seedFromString(seedWord) ^ ((opts.variantSeed ?? 0) >>> 0)) >>> 0;
  const rand = mulberry32(seed);
  const production = productionForWord(seedWord);
  const termSpec = terminalKindFor(seedWord, rand);

  const chars = [...seedWord];
  const letterCount = chars.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;

  const segments: LSegment[] = [];
  const rawLeaves: (LLeaf & { segAt: number })[] = [];
  const rawNodes: (LNode & { segAt: number })[] = [];
  const rawBuds: (LBudTip & { segAt: number })[] = [];
  let terminalRaw: { x: number; y: number; angle: number } | null = null;

  let nextPath = 1;
  const startWidth = 0.5 + rand() * 0.12;
  let state: TurtleState = {
    x: 0, y: 0, angle: UP + (rand() - 0.5) * 0.14,
    order: 0, path: 0, width: startWidth,
  };
  type Frame = { saved: TurtleState; branchWidth: number; hadSegment: boolean };
  const stack: Frame[] = [];

  const depthScale = (order: number) => Math.pow(0.8, order);

  for (const tok of production) {
    if (tok === "+") {
      state.angle += TURN * (1 + (rand() - 0.5) * 0.22);
    } else if (tok === "-") {
      state.angle -= TURN * (1 + (rand() - 0.5) * 0.22);
    } else if (tok === "v") {
      state.angle += state.angle >= UP ? 0.16 + rand() * 0.06 : -(0.16 + rand() * 0.06);
    } else if (tok === "[") {
      const branchWidth = state.width * 0.62;
      stack.push({
        saved: { ...state },
        branchWidth,
        hadSegment: false,
      });
      state = {
        ...state,
        order: state.order + 1,
        path: nextPath++,
        width: branchWidth,
      };
    } else if (tok === "]") {
      const frame = stack.pop();
      if (frame) {
        const parent = frame.saved;
        if (frame.hadSegment) {
          // Pipe model: the trunk keeps only the cross-section the
          // branch did not take.
          const kept = Math.sqrt(Math.max(parent.width * parent.width - frame.branchWidth * frame.branchWidth, 0.03));
          state = { ...parent, width: Math.max(kept, parent.width * 0.42) };
        } else {
          state = parent;
        }
        if (stack.length > 0) {
          const top = stack[stack.length - 1] as Frame;
          if (frame.hadSegment) top.hadSegment = true;
        }
      }
    } else if (tok === "*") {
      rawNodes.push({
        x: state.x, y: state.y,
        r: state.width * BASE_W * 0.62,
        birth: 0, segAt: segments.length - 1,
      });
    } else if (tok === "F" || tok === "f" || tok === "G") {
      const baseLen = tok === "G" ? STEP * 1.45 : tok === "f" ? STEP * 0.55 : STEP;
      const len = baseLen * depthScale(state.order) * (0.92 + rand() * 0.16);
      const x2 = state.x + Math.cos(state.angle) * len;
      const y2 = state.y + Math.sin(state.angle) * len;
      const w1 = state.width * BASE_W;
      state.width *= state.order === 0 ? 0.965 : 0.94;
      const w2 = state.width * BASE_W;
      segments.push({
        x1: state.x, y1: state.y, x2, y2,
        cx: (state.x + x2) / 2, cy: (state.y + y2) / 2,
        w1, w2, order: state.order, birth: 0, path: state.path,
      });
      if (stack.length > 0 && state.order > 0) {
        (stack[stack.length - 1] as Frame).hadSegment = true;
      }
      state.x = x2;
      state.y = y2;
      // Gravitropism: stems ease back toward up; branches resist a
      // little so wide limbs stay limbs. The trunk is held inside a
      // cone so a hard zigzag never loops.
      const grav = state.order === 0 ? 0.11 : 0.05;
      state.angle += (UP - state.angle) * grav;
      if (state.order === 0) {
        const lo = UP - 0.62;
        const hi = UP + 0.62;
        if (state.angle < lo) state.angle = lo + (state.angle - lo) * 0.4;
        if (state.angle > hi) state.angle = hi + (state.angle - hi) * 0.4;
      }
    } else if (tok === "L" || tok === "l" || tok === "d") {
      const narrow = tok === "l";
      const droop = tok === "d";
      const orderLen = state.order === 0 ? 0.34 : state.order === 1 ? 0.33 : 0.22;
      const len = orderLen * depthScale(state.order) * (narrow ? 0.82 : 1) * (0.88 + rand() * 0.24);
      const widF = narrow ? 0.42 : droop ? 0.44 : 0.52;
      const curveSign = Math.cos(state.angle) < 0 ? 1 : -1;
      const shadeRoll = rand();
      rawLeaves.push({
        x: state.x, y: state.y, angle: state.angle,
        len, wid: len * widF * (0.9 + rand() * 0.2),
        curve: curveSign * (droop ? 0.5 + rand() * 0.25 : 0.2 + rand() * 0.24),
        alpha: shadeRoll < 0.1 ? 0.38 + rand() * 0.1 : 0.56 + rand() * 0.29,
        birth: 0, segAt: segments.length - 1,
        narrow, droop,
      });
    } else if (tok === "B") {
      rawBuds.push({
        x: state.x, y: state.y, angle: state.angle,
        size: 0.11 * depthScale(state.order) * (0.9 + rand() * 0.2),
        birth: 0, segAt: segments.length - 1,
      });
    } else if (tok === "T") {
      terminalRaw = { x: state.x, y: state.y, angle: state.angle };
    }
  }

  // Segment cap: shed deepest branchwork first (word length is the
  // iteration count, and it is capped). Main stems always survive.
  while (segments.length > 120) {
    let cut = -1;
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      if ((segments[i] as LSegment).order >= 2) { cut = i; break; }
    }
    if (cut < 0) {
      for (let i = segments.length - 1; i >= 0; i -= 1) {
        if ((segments[i] as LSegment).order >= 1) { cut = i; break; }
      }
    }
    if (cut < 0) break;
    segments.splice(cut, 1);
  }

  // Births follow generation (emission) order: stem first in the
  // order it was laid, a branch just after its node, leaves a beat
  // after the segment that carries them, the terminal last.
  const segTotal = Math.max(1, segments.length);
  segments.forEach((seg, i) => {
    seg.birth = 0.03 + 0.58 * (i / segTotal);
  });
  const birthAt = (segAt: number) => {
    if (segAt < 0) return 0.04;
    const seg = segments[Math.min(segAt, segments.length - 1)];
    return seg ? Math.min(0.82, seg.birth + 0.05) : 0.04;
  };
  const leaves: LLeaf[] = rawLeaves.map((l) => ({
    x: l.x, y: l.y, angle: l.angle, len: l.len, wid: l.wid,
    curve: l.curve, alpha: l.alpha, birth: birthAt(l.segAt),
    narrow: l.narrow, droop: l.droop,
  }));
  const nodes: LNode[] = rawNodes.map((n) => ({
    x: n.x, y: n.y, r: n.r, birth: birthAt(n.segAt),
  }));
  const buds: LBudTip[] = rawBuds.map((b) => ({
    x: b.x, y: b.y, angle: b.angle, size: b.size, birth: birthAt(b.segAt),
  }));

  // Bend each segment toward the turns of its neighbours on the same
  // path — soft joints curve, hard kinks stay straight into the joint.
  const byPath = new Map<number, LSegment[]>();
  for (const seg of segments) {
    const run = byPath.get(seg.path) ?? [];
    run.push(seg);
    byPath.set(seg.path, run);
  }
  const segAngle = (s: LSegment) => Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  for (const run of byPath.values()) {
    run.forEach((seg, i) => {
      const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
      const a = segAngle(seg);
      const soft = (d: number) => (Math.abs(d) < 0.36 ? d : 0);
      const prev = run[i - 1];
      const next = run[i + 1];
      const tIn = prev ? soft(a - segAngle(prev)) : 0;
      const tOut = next ? soft(segAngle(next) - a) : 0;
      const off = len * 0.16 * (tIn + tOut);
      seg.cx = (seg.x1 + seg.x2) / 2 + -Math.sin(a) * off;
      seg.cy = (seg.y1 + seg.y2) / 2 + Math.cos(a) * off;
    });
  }

  // Terminal detail (petals / seed spray), seeded after the walk.
  let terminal: LTerminal | null = null;
  if (terminalRaw) {
    const kind = termSpec.kind;
    const sizeByKind: Record<TerminalKind, number> = {
      leaf: 0.26, bud: 0.13, flower: 0.22, seedhead: 0.2,
    };
    const size = sizeByKind[kind] * (0.72 + letterCount * 0.02) * (0.9 + rand() * 0.2);
    const petals: LPetal[] = [];
    if (kind === "flower" || kind === "bud") {
      const n = 5 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i += 1) {
        const fan = n === 1 ? 0 : (i / (n - 1) - 0.5) * 1.8;
        petals.push({
          angle: fan + (rand() - 0.5) * 0.36,
          lenF: (0.78 + rand() * 0.5) * (1 - Math.abs(fan) * 0.13),
          widF: 0.48 + rand() * 0.2,
          phase: rand(),
        });
      }
    }
    const seeds: LSeed[] = [];
    if (kind === "seedhead") {
      const n = 5 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i += 1) {
        const off = n === 1 ? 0 : (i / (n - 1) - 0.5) * 1.35;
        const slen = size * (1.15 + rand() * 0.4) * (1 - Math.abs(off) * 0.16);
        const extra: { t: number; r: number }[] = [];
        if (rand() < 0.6) extra.push({ t: 0.55 + rand() * 0.2, r: 0.7 + rand() * 0.3 });
        seeds.push({ angleOff: off, len: slen, dotR: size * (0.105 + rand() * 0.035), extra });
      }
    }
    terminal = {
      kind,
      x: terminalRaw.x, y: terminalRaw.y,
      angle:
        terminalRaw.angle +
        (termSpec.nodding ? (Math.cos(terminalRaw.angle) < 0 ? 0.5 : -0.5) : 0),
      size, birth: 0.8, nodding: termSpec.nodding, petals, seeds,
    };
    if (kind === "leaf") {
      const curveSign = Math.cos(terminal.angle) < 0 ? 1 : -1;
      leaves.push({
        x: terminal.x, y: terminal.y, angle: terminal.angle,
        len: size * 1.35, wid: size * 0.62,
        curve: curveSign * (termSpec.nodding ? 0.75 : 0.4),
        alpha: 0.66 + rand() * 0.24,
        birth: 0.8, narrow: false, droop: termSpec.nodding,
      });
    }
  }

  // Normalise: uniform scale to the target height for the word
  // length, width capped against height so a wide vowel branch
  // never sprawls, then centre over the foot.
  const targetH =
    letterCount <= 1 ? 0.44 : letterCount === 2 ? 0.52 : 0.62 + Math.min(letterCount, 14) * 0.032;
  const pts: [number, number][] = [];
  for (const s of segments) pts.push([s.x1, s.y1], [s.x2, s.y2]);
  for (const l of leaves) {
    const ta = l.angle + l.curve * 0.55;
    pts.push([l.x + Math.cos(ta) * l.len, l.y + Math.sin(ta) * l.len]);
  }
  if (terminal) pts.push([terminal.x, terminal.y]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [px, py] of pts) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 0; minY = 0; maxY = 1; }
  const rawW = Math.max(0.05, maxX - minX);
  const rawH = Math.max(0.05, maxY - minY);
  let scale = targetH / rawH;
  if (rawW * scale > targetH * 1.05) scale = (targetH * 1.05) / rawW;
  const centreX = (minX + maxX) / 2;
  const baseX = 0;
  const baseY = (0 - minY) * scale;
  const X = (x: number) => (x - centreX) * scale + baseX;
  const Y = (y: number) => (y - minY) * scale;
  const S = (v: number) => v * scale;

  for (const s of segments) {
    s.x1 = X(s.x1); s.y1 = Y(s.y1); s.x2 = X(s.x2); s.y2 = Y(s.y2);
    s.cx = X(s.cx); s.cy = Y(s.cy);
    s.w1 = S(s.w1); s.w2 = S(s.w2);
  }
  for (const l of leaves) {
    l.x = X(l.x); l.y = Y(l.y); l.len = S(l.len); l.wid = S(l.wid);
  }
  for (const n of nodes) { n.x = X(n.x); n.y = Y(n.y); n.r = S(n.r); }
  for (const b of buds) { b.x = X(b.x); b.y = Y(b.y); b.size = S(b.size); }
  if (terminal) {
    terminal.x = X(terminal.x); terminal.y = Y(terminal.y);
    terminal.size = S(terminal.size);
    for (const sd of terminal.seeds) { sd.len = S(sd.len); sd.dotR = S(sd.dotR); }
  }

  const form: LPlant["form"] =
    letterCount <= 1 && letterClass(seedWord, seedWord, 0) === "vowelI" && [...seedWord].some((c) => /[\p{L}]/u.test(c)) && fold([...seedWord].find((c) => /[\p{L}]/u.test(c)) ?? "") === "i"
      ? "single-leaf"
      : letterCount <= 2
        ? "sprout"
        : "stem";

  const pebble =
    letterCount >= 1 && letterCount <= 2 && form !== "single-leaf" && !/^\?+$/.test(seedWord)
      ? {
          x: X(0), y: baseY,
          rx: S(0.17), ry: S(0.075),
          rot: (rand() - 0.5) * 0.5,
        }
      : null;

  // Proportion guard: leaves, terminals and stems keep the size
  // relative to the plant, never to the raw step they were drawn
  // with — a one-letter word must not inherit a giant leaf merely
  // because its raw height was small.
  const maxLeaf = Math.max(0.13, targetH * 0.32);
  for (const l of leaves) {
    const clamped = Math.min(Math.max(l.len, targetH * 0.18), maxLeaf);
    const f = l.len > 0 ? clamped / l.len : 1;
    l.len = clamped;
    l.wid *= f;
  }
  for (const b of buds) {
    if (b.size > 0.085) b.size = 0.085;
  }
  if (terminal) {
    const cap: Record<TerminalKind, number> = {
      leaf: 0.16, bud: 0.105, flower: 0.165, seedhead: 0.15,
    };
    const c = cap[terminal.kind];
    if (terminal.size > c) {
      const f = c / terminal.size;
      terminal.size = c;
      for (const sd of terminal.seeds) {
        sd.len *= f;
        sd.dotR *= f;
      }
    }
  }
  let maxW = 0;
  for (const s of segments) maxW = Math.max(maxW, s.w1);
  const wCap = targetH * 0.03;
  if (maxW > wCap) {
    const f = wCap / maxW;
    for (const s of segments) { s.w1 *= f; s.w2 *= f; }
  }
  for (const n of nodes) {
    if (n.r > 0.02) n.r = 0.02;
  }
  if (pebble) {
    if (pebble.rx > 0.07) pebble.rx = 0.07;
    if (pebble.ry > 0.03) pebble.ry = 0.03;
  }

  return {
    word,
    seed,
    production,
    form,
    segments,
    leaves,
    nodes,
    buds,
    terminal,
    pebble,
    height: rawH * scale,
    width: rawW * scale,
    baseX,
    baseY,
    footX: X(0),
    letterCount,
  };
}
