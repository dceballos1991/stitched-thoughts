// Static demo content for /about (direction B: shown, not told). Every
// piece mirrors a real surface — same words the corpus uses, same caps
// the domain enforces (a stitch of at most fifty words, a strand of at
// most eight stitches) — so the walkthrough never invents a feature.
// Nothing here reads client state; the page stays static and fast.
import type { HandMark, Stitch, Thread } from "@/domain/types";
import { buildHandMark, type CapturedPoint } from "@/features/hand/stroke";

// Demo marks are drawn through the pad's own stroke builder, so they
// carry the same variable-width ink outline a hand-drawn mark has.
function loopMark(id: string, cx: number, cy: number, rx: number, ry: number): HandMark {
  const points: CapturedPoint[] = [];
  const steps = 30;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const angle = -Math.PI / 2 + t * Math.PI * 2.6;
    points.push({
      x: cx + Math.cos(angle) * rx * (1 - t * 0.22),
      y: cy + Math.sin(angle) * ry * (1 - t * 0.22),
      t: i * 34,
      pressure: 0.55,
    });
  }
  const built = buildHandMark([points]);
  return { id, ...built, createdAt: "2026-12-01T00:00:00.000Z" };
}

function waveMark(id: string, baseY: number, amp: number): HandMark {
  const points: CapturedPoint[] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i += 1) {
    points.push({ x: 22 + i * 6, y: baseY + Math.sin(i * 0.85) * amp, t: i * 30, pressure: 0.5 });
  }
  const built = buildHandMark([points]);
  return { id, ...built, createdAt: "2026-12-01T00:00:00.000Z" };
}

export const DEMO_MARKS: Record<string, HandMark> = {
  lateFerry: loopMark("about-mark-late-ferry", 96, 34, 58, 20),
  sabel: waveMark("about-mark-sabel", 34, 9),
  milo: loopMark("about-mark-milo", 88, 36, 44, 17),
  marrow: waveMark("about-mark-marrow", 30, 12),
  wren: loopMark("about-mark-wren", 100, 35, 36, 26),
};

function stitch(
  id: string,
  hand: string,
  signature: "named" | "anonymous",
  penName: string | null,
  parentStitchId: string | null,
  text: string,
  handMark: HandMark | null = null,
): Stitch {
  return {
    id,
    threadId: "about-demo",
    parentStitchId,
    hand,
    signature,
    penName,
    isMine: false,
    handMark,
    text,
    createdAt: "2026-12-10T08:00:00.000Z",
  };
}

/** The stitch-lift demo: four hands in turn, one anonymous, each under fifty words. */
export const REVEAL_THREAD: Thread = {
  id: "about-demo",
  form: "story",
  title: null,
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: "2026-12-10T08:00:00.000Z",
  knottedAt: null,
  keptByMe: false,
  strands: [{ endStitchId: "rv4", length: 4, knotted: false }],
  stitches: [
    stitch(
      "rv1",
      "hand-late-ferry",
      "named",
      "late_ferry",
      null,
      "Eleven forty, and the last passenger climbs aboard carrying a wedding cake in a hatbox, both hands under it like a baby.",
      DEMO_MARKS.lateFerry,
    ),
    stitch(
      "rv2",
      "hand-anon-ford",
      "anonymous",
      null,
      "rv1",
      "Halfway there the ford is flooded to the running boards, brown water over the stones. She leans over my shoulder and says, do not you dare.",
    ),
    stitch(
      "rv3",
      "hand-milo",
      "named",
      "milo finch",
      "rv2",
      "Then the man asleep behind the coats sits up. He has waders, he says, standing up in his socks. I can carry the cake.",
      DEMO_MARKS.milo,
    ),
    stitch(
      "rv4",
      "hand-marrow",
      "named",
      "marrow",
      "rv3",
      "We come down the lane with the hatbox held high through the ford. Her sister laughs until she has to sit down on the steps.",
      DEMO_MARKS.marrow,
    ),
  ],
};

/** The strand-map demo: two strands parting after the third stitch. */
export const STRANDS_THREAD: Thread = {
  id: "about-demo-strands",
  form: "story",
  title: null,
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: "2026-12-10T08:00:00.000Z",
  knottedAt: null,
  keptByMe: false,
  strands: [
    { endStitchId: "st4", length: 4, knotted: false },
    { endStitchId: "st6", length: 5, knotted: false },
  ],
  stitches: [
    stitch("st1", "hand-milo", "named", "milo finch", null, "The letter box on Mill Lane has stood since before the mill closed."),
    stitch("st2", "hand-sabel", "named", "sabel", "st1", "This morning there was a letter inside it anyway, no stamp, no name."),
    stitch("st3", "hand-ina", "anonymous", null, "st2", "It said the lane could keep what it was given. Not the fields."),
    stitch("st4", "hand-wren", "named", "wren adler", "st3", "So we began leaving ours, one a week, folded small, for neighbours."),
    stitch("st5", "hand-joost", "anonymous", null, "st3", "Mine stays unsent. Some letters do their work in the drawer."),
    stitch("st6", "hand-marrow", "named", "marrow", "st5", "By winter the box was full every friday, and nobody watched it anymore."),
  ],
};

/** The knotted-thread demo: five stitches, closed, colophon at the end. */
export const KNOTTED_THREAD: Thread = {
  id: "about-demo-knotted",
  form: "poem",
  title: "the river, going home",
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: "2026-12-01T08:00:00.000Z",
  knottedAt: "2026-12-08T08:00:00.000Z",
  keptByMe: false,
  strands: [{ endStitchId: "kn5", length: 5, knotted: true }],
  stitches: [
    stitch(
      "kn1",
      "hand-late-ferry",
      "named",
      "late_ferry",
      null,
      "When the river reaches the third step, leave the furniture. It knows the way out.",
      DEMO_MARKS.lateFerry,
    ),
    stitch(
      "kn2",
      "hand-anon-cat",
      "anonymous",
      null,
      "kn1",
      "The cat goes in the pillowcase too, if the letters will share. Boots by the door. Torch charged.",
    ),
    stitch(
      "kn3",
      "hand-milo",
      "named",
      "milo finch",
      "kn2",
      "Mrs. Dale comes up the lane with her brother's ladder, knee-deep already, swearing at the sky.",
      DEMO_MARKS.milo,
    ),
    stitch(
      "kn4",
      "hand-sabel",
      "named",
      "sabel",
      "kn3",
      "By morning the water is in the pantry, lifting jam jars like slow boats.",
      DEMO_MARKS.sabel,
    ),
    stitch(
      "kn5",
      "hand-marrow",
      "named",
      "marrow",
      "kn4",
      "When the river falls, count what stayed. Not the chairs. The names in the margins.",
      DEMO_MARKS.marrow,
    ),
  ],
};

/** One month of kept days for the calendar demo: ink kept, ring rested, dash missed. */
export type DemoDay = "kept" | "rested" | "missed" | "today" | "blank";

export const DEMO_MONTH: DemoDay[] = [
  "blank", "blank", "blank", "blank", "blank", "kept", "kept",
  "kept", "rested", "kept", "kept", "kept", "kept", "missed",
  "kept", "kept", "rested", "kept", "kept", "kept", "kept",
  "kept", "missed", "kept", "kept", "kept", "kept", "today",
];
