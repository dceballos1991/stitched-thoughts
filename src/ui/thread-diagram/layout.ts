// Pure layout for the thread diagram (strands round, ST1): stitch
// points on organic curves hanging from the opening knot to a fringe
// of strand endings at the bottom. Nothing here touches the DOM, so
// the same thread always lays out the same way — the slight irregular
// jitter is seeded by the stitch ids themselves, never by randomness
// at render time.
//
// Shape (loom direction, roots knot): the shared opening runs down
// the middle as a trunk; past the first split each strand eases
// toward its own lane at the bottom, splits landing at their real
// depths. A stitch shared by several strands takes the mean of the
// positions its strands give it, so a later split inside one strand
// (a fork within a fork's path) still reads as a fork: the shared
// stitch sits between its lanes and the strands part after it.
import type { DiagramStrand, DiagramStitch } from "./model";

export type DiagramPoint = { x: number; y: number };

export type DiagramMetrics = {
  width: number;
  height: number;
  /** Centre of the tied opening knot. */
  knotY: number;
  /** The opening stitch's dot. */
  topY: number;
  /** Every strand ending's dot; the tassels hang below this fringe. */
  bottomY: number;
  /** Vertical step between trunk stitches. */
  trunkStep: number;
  /** Strand lane inset as a fraction of width (the strip's lanes sit closer, so its parting still falls steeply). */
  laneMargin: number;
  dotRadius: number;
  openingDotRadius: number;
};

/** The full diagram's frame (the loom proportions, at column width). */
export const FULL_METRICS: DiagramMetrics = {
  width: 360,
  height: 372,
  knotY: 20,
  topY: 44,
  bottomY: 330,
  trunkStep: 30,
  laneMargin: 0.19,
  dotRadius: 4.5,
  openingDotRadius: 5.5,
};

/**
 * The folded strip's frame: the same upright shape at miniature
 * scale, shown 64px tall beside its text line (Opus taste round).
 * The frame keeps the full diagram's proportions — trunk, parting
 * strands, fringe — so the miniature reads as the tree stood on end,
 * never as a flattened row.
 */
export const STRIP_METRICS: DiagramMetrics = {
  width: 96,
  height: 106,
  knotY: 8,
  topY: 18,
  bottomY: 88,
  trunkStep: 9,
  laneMargin: 0.17,
  dotRadius: 4,
  openingDotRadius: 5,
};

export type DiagramLayout = {
  metrics: DiagramMetrics;
  /** Unique stitches in first-seen order, opening first. */
  stitches: DiagramStitch[];
  points: Map<string, DiagramPoint>;
  /** The seeded bow of the segment arriving at each stitch (-1..1). */
  bowOf: Map<string, number>;
  /** Leading stitches every strand shares (the trunk before the first split). */
  shared: number;
};

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** A tiny deterministic PRNG (mulberry32) over a string seed. */
function seededRandom(seed: string): () => number {
  let state = hashString(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smooth(frac: number): number {
  return frac * frac * (3 - 2 * frac);
}

function lerp(from: number, to: number, frac: number): number {
  return from + (to - from) * frac;
}

function laneX(index: number, count: number, width: number, laneMargin: number): number {
  const centre = width / 2;
  if (count <= 1) return centre;
  const margin = width * laneMargin;
  return margin + (index * (width - margin * 2)) / (count - 1);
}

/** Leading stitches whose ids agree across every strand path. */
export function sharedPrefixOf(paths: readonly (readonly DiagramStitch[])[]): number {
  const first = paths[0];
  if (first === undefined) return 0;
  let shared = 0;
  for (let depth = 0; depth < first.length; depth += 1) {
    const id = first[depth]?.id;
    if (id !== undefined && paths.every((path) => path[depth]?.id === id)) {
      shared += 1;
    } else {
      break;
    }
  }
  return shared;
}

/**
 * Lay out every stitch of every strand. `seed` should name the thread
 * (the component derives it from the stitch ids) so the hand-placed
 * irregularity is stable for a thread and differs between threads.
 */
export function layoutDiagram(
  strands: readonly DiagramStrand[],
  seed: string,
  metrics: DiagramMetrics,
): DiagramLayout {
  const paths = strands.map((strand) => strand.stitches).filter((path) => path.length > 0);
  const shared = sharedPrefixOf(paths);
  const centreX = metrics.width / 2;
  const forkY = shared > 0 ? metrics.topY + (shared - 1) * metrics.trunkStep : metrics.topY;

  const totals = new Map<string, { x: number; y: number; n: number }>();
  const stitches: DiagramStitch[] = [];
  const seen = new Set<string>();
  paths.forEach((path, strandIndex) => {
    const lane = laneX(strandIndex, paths.length, metrics.width, metrics.laneMargin);
    path.forEach((stitch, depth) => {
      if (!seen.has(stitch.id)) {
        seen.add(stitch.id);
        stitches.push(stitch);
      }
      let point: DiagramPoint;
      if (depth < shared) {
        point = { x: centreX, y: metrics.topY + depth * metrics.trunkStep };
      } else {
        const remaining = Math.max(1, path.length - shared);
        const frac = (depth - shared + 1) / remaining;
        point = {
          x: lerp(centreX, lane, smooth(frac)),
          y: lerp(forkY, metrics.bottomY, frac),
        };
      }
      const total = totals.get(stitch.id) ?? { x: 0, y: 0, n: 0 };
      total.x += point.x;
      total.y += point.y;
      total.n += 1;
      totals.set(stitch.id, total);
    });
  });

  const endIds = new Set(strands.map((strand) => strand.endStitchId));
  const points = new Map<string, DiagramPoint>();
  const bowOf = new Map<string, number>();
  for (const stitch of stitches) {
    const total = totals.get(stitch.id);
    if (total === undefined) continue;
    const rand = seededRandom(`${seed}:${stitch.id}`);
    const inTrunk = stitches.indexOf(stitch) < shared;
    // A breath of irregularity, hand-placed feeling rather than ruled:
    // trunk stitches barely move, endings keep their fringe line (y
    // fixed) and wander a little sideways instead.
    const dxScale = inTrunk ? 0.35 : endIds.has(stitch.id) ? 1.3 : 1;
    const jitterX = (rand() * 2 - 1) * 3.4 * dxScale;
    const jitterY = endIds.has(stitch.id) ? 0 : (rand() * 2 - 1) * 2.4 * (inTrunk ? 0.4 : 1);
    points.set(stitch.id, {
      x: total.x / total.n + jitterX,
      y: total.y / total.n + jitterY,
    });
    bowOf.set(stitch.id, rand() * 2 - 1);
  }

  return { metrics, stitches, points, bowOf, shared };
}

/**
 * The order the segments draw on in when the map grows itself:
 * the shared trunk first (from the knot), then each strand forks
 * off in strand order, stitch by stitch along its path. A stitch
 * shared by a subtree keeps the place of the first strand through
 * it, so a nested fork grows with its parent strand. The opening
 * stitch has no segment and is absent. Values are 0..n-1 over the
 * segments, ready for `drawOnDelayClass(order, count)`.
 */
export function segmentDrawOrder(
  layout: DiagramLayout,
  strands: readonly DiagramStrand[],
): Map<string, number> {
  type Key = { stitch: DiagramStitch; phase: number; strand: number; depth: number; index: number };
  const keys: Key[] = [];
  layout.stitches.forEach((stitch, index) => {
    if (stitch.parentStitchId === null) {
      return;
    }
    const strandIndex = strands.findIndex((strand) =>
      strand.stitches.some((entry) => entry.id === stitch.id),
    );
    const depth =
      strandIndex >= 0
        ? (strands[strandIndex]?.stitches.findIndex((entry) => entry.id === stitch.id) ?? index)
        : index;
    keys.push({
      stitch,
      phase: index < layout.shared ? 0 : 1,
      strand: Math.max(0, strandIndex),
      depth,
      index,
    });
  });
  keys.sort(
    (a, b) => a.phase - b.phase || a.strand - b.strand || a.depth - b.depth || a.index - b.index,
  );
  return new Map(keys.map((key, order) => [key.stitch.id, order]));
}

/**
 * One gentle S-curve between two stitch points, mostly vertical with
 * vertical tangents at both ends, bowed sideways by `bow` (the seeded
 * irregularity, scaled by the caller's slack: a taut path bows less,
 * a slackened one more).
 */
export function segmentPath(from: DiagramPoint, to: DiagramPoint, bow: number): string {
  const dy = (to.y - from.y) / 2;
  const c1x = from.x + bow * 0.35;
  const c2x = to.x + bow * 0.65;
  const f = (n: number) => n.toFixed(1);
  return `M ${f(from.x)} ${f(from.y)} C ${f(c1x)} ${f(from.y + dy)}, ${f(c2x)} ${f(to.y - dy)}, ${f(to.x)} ${f(to.y)}`;
}

/** The tied opening knot: two loops pinched at the centre. */
export function openingKnotPath(centreX: number, centreY: number, scale: number): string {
  const w = 12 * scale;
  const h = 7.5 * scale;
  const f = (n: number) => n.toFixed(1);
  const cx = centreX;
  const cy = centreY;
  return [
    `M ${f(cx - w)} ${f(cy)}`,
    `C ${f(cx - w)} ${f(cy - h)}, ${f(cx - w * 0.18)} ${f(cy - h)}, ${f(cx)} ${f(cy)}`,
    `C ${f(cx + w * 0.18)} ${f(cy + h)}, ${f(cx + w)} ${f(cy + h)}, ${f(cx + w)} ${f(cy)}`,
    `C ${f(cx + w)} ${f(cy - h)}, ${f(cx + w * 0.18)} ${f(cy - h)}, ${f(cx)} ${f(cy)}`,
    `C ${f(cx - w * 0.18)} ${f(cy + h)}, ${f(cx - w)} ${f(cy + h)}, ${f(cx - w)} ${f(cy)}`,
  ].join(" ");
}
