// Growth scheduler (wave 8): typing earns growth events — SPROUT a new
// plant, or GROW an existing one a stage (taller, a leaf, a bud, a
// bloom). Events queue here and animate under a hard concurrency cap:
// at most N segments run at once, a new one starts only when a slot
// frees, staggered by a seed-derived gap so starts feel organic rather
// than metronomic. Under a long fast burst the queue drains steadily;
// when it runs long, grows merge into one bigger step (several grows on
// one plant become one segment, grows landing on a still-queued sprout
// raise its target) and the oldest low-value sprouts drop, so the
// garden never lags minutes behind the words.
//
// Determinism: every duration, gap, step and delay is a hash of the
// plant's own seed (plants.ts staging helpers). Given the same event
// sequence and tick times, the same garden results — and outside the
// overload drop path, the final garden depends only on the words:
// nothing a sprout earned is ever lost, grows only merge. Replayed with
// fixed timestamps the whole machine is reproducible (scheduler.test.ts).
//
// The scheduler mutates plant segment fields in place (animFrom/animTo/
// animStartAt/animDurationMs, growthTarget, tier, openedAt, bornAt at
// sprout). Callers own the plant list; lookups come in per call.
import { growthOf } from "./draw";
import {
  autoGrowDelayMs,
  growStepFor,
  isWithering,
  segmentDurationMs,
  sproutTargetFor,
  startGapMs,
  targetOf,
  tierBoostFor,
  witherDurationMs,
  witherFinished,
  type Plant,
} from "./plants";

export type GrowthEventInput = {
  kind: "sprout" | "grow";
  plantId: string;
  /** grow only: growth delta this step carries (merged grows sum here) */
  step?: number;
  /** grow only: bloom a closed bud when this step lands */
  bloom?: boolean;
  /** coalescing survival: higher wins when the queue must shed events */
  priority: number;
  enqueuedAt: number;
  /** chained continuation of this plant's own just-finished segment:
   *  starts as soon as a slot frees, with no stagger gap (garden-look,
   *  so a growing stem never pauses between its stages) */
  chain?: boolean;
};

type QueuedEvent = GrowthEventInput & { seq: number; seed: number };

type ActiveEntry = {
  event: QueuedEvent;
  plantId: string;
  startedAt: number;
  endsAt: number;
};

export type PlantLookup = (plantId: string) => Plant | undefined;

/** How many growth segments may run at once on a sheet this wide. */
export function growthCapForWidth(sheetWidthPx: number): number {
  // garden-tall raised the phone cap 3 → 4: sprout segments run
  // 1.6–2.7 s now, and at cap 3 the queue wait alone put the median
  // word-to-visible lag near 3 s at 20 cps. Four concurrent vector
  // plants still measured ~1–2 ms/frame at 4x CPU throttle.
  return sheetWidthPx < 640 ? 4 : 5;
}

const EPS = 1e-6;

export class GrowthScheduler {
  onSproutStart: ((plant: Plant) => void) | null = null;
  onGrowStart: ((plant: Plant, event: GrowthEventInput) => void) | null = null;
  onPlantGrown: ((plant: Plant) => void) | null = null;
  /** a queued sprout was shed under overload; the caller removes the plant */
  onDrop: ((plantId: string) => void) | null = null;

  private queue: QueuedEvent[] = [];
  private active = new Map<string, ActiveEntry>();
  private autos = new Map<string, number>();
  private seq = 0;
  private lastStartAt: number | null = null;
  private reduced = false;

  constructor(private opts: { maxConcurrent: number; maxQueue: number }) {}

  setCap(maxConcurrent: number): void {
    this.opts.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
  }

  setMaxQueue(maxQueue: number): void {
    this.opts.maxQueue = Math.max(1, Math.floor(maxQueue));
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
  }

  get queueLength(): number {
    return this.queue.length;
  }

  get activeCount(): number {
    return this.active.size;
  }

  hasWork(): boolean {
    return this.queue.length > 0 || this.active.size > 0 || this.autos.size > 0;
  }

  hasPendingFor(plantId: string): boolean {
    return (
      this.active.has(plantId) ||
      this.autos.has(plantId) ||
      this.queue.some((event) => event.plantId === plantId)
    );
  }

  clear(): void {
    this.queue = [];
    this.active.clear();
    this.autos.clear();
    this.lastStartAt = null;
  }

  enqueue(event: GrowthEventInput, lookup: PlantLookup): void {
    const plant = lookup(event.plantId);
    if (plant === undefined) {
      return;
    }
    this.autos.delete(event.plantId);
    if (event.kind === "sprout") {
      plant.growthTarget = Math.max(targetOf(plant), sproutTargetFor(plant.kind));
      this.push(event, plant.seed);
      this.coalesce();
      return;
    }
    const step = event.step ?? growStepFor(plant);
    if (event.bloom === true) {
      plant.bloomPending = true;
    }
    const queuedSprout = this.queue.some(
      (queued) => queued.plantId === event.plantId && queued.kind === "sprout",
    );
    plant.growthTarget = Math.min(1, targetOf(plant) + step);
    if (queuedSprout || this.active.has(event.plantId)) {
      // Absorbed: the queued sprout aims higher, or the running
      // segment's completion chains the remainder. No new event.
      return;
    }
    const queuedGrow = this.queue.find(
      (queued) => queued.plantId === event.plantId && queued.kind === "grow",
    );
    if (queuedGrow !== undefined) {
      queuedGrow.step = (queuedGrow.step ?? 0) + step;
      queuedGrow.bloom = queuedGrow.bloom === true || event.bloom === true;
      queuedGrow.priority = Math.max(queuedGrow.priority, event.priority);
      return;
    }
    this.push({ ...event, step }, plant.seed);
    this.coalesce();
  }

  /**
   * Advance the machine to `now`: finish due segments, promote due
   * quiet finishes, then start queued segments while slots and the
   * stagger gap allow. Returns what started and completed this tick.
   */
  tick(now: number, lookup: PlantLookup): { started: string[]; completed: string[] } {
    const started: string[] = [];
    const completed: string[] = [];
    this.promoteAutos(now, lookup);
    for (const entry of [...this.active.values()]) {
      if (now >= entry.endsAt) {
        this.finishSegment(entry, now, lookup, completed);
      }
    }
    while (this.active.size < this.opts.maxConcurrent) {
      const index = this.pickNextIndex(now);
      if (index < 0) {
        break;
      }
      const event = this.queue[index] as QueuedEvent;
      const plant = lookup(event.plantId);
      if (plant === undefined) {
        this.queue.splice(index, 1);
        continue;
      }
      if (
        event.chain !== true &&
        this.lastStartAt !== null &&
        now < this.lastStartAt + startGapMs(event.seed)
      ) {
        break;
      }
      this.queue.splice(index, 1);
      if (!this.startSegment(event, plant, now, started)) {
        continue;
      }
      this.lastStartAt = now;
      if (this.reduced) {
        const entry = this.active.get(plant.id);
        if (entry !== undefined) {
          this.finishSegment(entry, now, lookup, completed);
        }
      }
    }
    return { started, completed };
  }

  /** Next wall-clock moment work becomes startable (reduced-motion wakes). */
  nextWakeAt(now: number): number | null {
    let best: number | null = null;
    for (const due of this.autos.values()) {
      if (best === null || due < best) {
        best = due;
      }
    }
    const index = this.pickNextIndex(now);
    if (index >= 0 && this.lastStartAt !== null) {
      const event = this.queue[index] as QueuedEvent;
      const ready = this.lastStartAt + startGapMs(event.seed);
      if (best === null || ready < best) {
        best = ready;
      }
    }
    if (best === null || best <= now) {
      return best !== null && best <= now ? now : null;
    }
    return best;
  }

  private push(event: GrowthEventInput, seed: number): void {
    this.queue.push({ ...event, seq: this.seq, seed });
    this.seq += 1;
  }

  private promoteAutos(now: number, lookup: PlantLookup): void {
    let promoted = false;
    for (const [plantId, due] of [...this.autos.entries()]) {
      if (now < due) {
        continue;
      }
      this.autos.delete(plantId);
      const plant = lookup(plantId);
      if (plant === undefined) {
        continue;
      }
      // A quiet finish earns full growth; the segment delta is measured
      // at start, so the step here just says "the rest of the way".
      plant.growthTarget = 1;
      this.push(
        {
          kind: "grow",
          plantId,
          step: 1,
          bloom: plant.bloomPending === true,
          priority: 2,
          enqueuedAt: due,
        },
        plant.seed,
      );
      promoted = true;
    }
    if (promoted) {
      this.coalesce();
    }
  }

  private pickNextIndex(now: number): number {
    if (this.queue.length === 0) {
      return -1;
    }
    // A sprout that has waited most of a second goes next regardless:
    // new growth stays prompt even while chains and grows drain.
    const agedSprout = this.queue.findIndex(
      (event) => event.kind === "sprout" && now - event.enqueuedAt >= 900,
    );
    if (agedSprout >= 0) {
      return agedSprout;
    }
    // Under pressure, grows go before older sprouts: finishing what is
    // planted beats rooting more, and the queue sheds sprouts instead.
    if (this.queue.length > Math.floor(this.opts.maxQueue * 0.6)) {
      const growIndex = this.queue.findIndex((event) => event.kind === "grow");
      if (growIndex >= 0) {
        return growIndex;
      }
    }
    return 0;
  }

  private coalesce(): void {
    while (this.queue.length > this.opts.maxQueue) {
      let victimIndex = -1;
      let victim: QueuedEvent | undefined;
      for (let i = 0; i < this.queue.length; i += 1) {
        const event = this.queue[i] as QueuedEvent;
        if (event.kind !== "sprout") {
          continue;
        }
        if (
          victim === undefined ||
          event.priority < victim.priority ||
          (event.priority === victim.priority && event.seq < victim.seq)
        ) {
          victim = event;
          victimIndex = i;
        }
      }
      if (victim === undefined) {
        // Only grows left: shed the smallest, oldest step. Its growth
        // stays in the plant's target, so a quiet finish still lands it.
        for (let i = 0; i < this.queue.length; i += 1) {
          const event = this.queue[i] as QueuedEvent;
          if (
            victim === undefined ||
            (event.step ?? 0) < (victim.step ?? 0) ||
            ((event.step ?? 0) === (victim.step ?? 0) && event.seq < victim.seq)
          ) {
            victim = event;
            victimIndex = i;
          }
        }
      }
      if (victim === undefined || victimIndex < 0) {
        return;
      }
      this.queue.splice(victimIndex, 1);
      if (victim.kind === "sprout") {
        this.onDrop?.(victim.plantId);
      } else if (!this.autos.has(victim.plantId)) {
        this.autos.set(
          victim.plantId,
          victim.enqueuedAt + autoGrowDelayMs(victim.seed),
        );
      }
    }
  }

  private startSegment(
    event: QueuedEvent,
    plant: Plant,
    now: number,
    started: string[],
  ): boolean {
    const held = growthOf(plant, now);
    plant.animTierFrom = undefined;
    let from: number;
    let to: number;
    if (event.kind === "sprout") {
      from = 0;
      to = Math.min(targetOf(plant), sproutTargetFor(plant.kind));
      plant.bornAt = this.reduced ? 0 : now;
    } else if (held >= 0.999) {
      // At target: a grow beat is taller/fuller (tier) or a bloom.
      // Growth holds flat at its target while tier eases up (draw.ts
      // tierForPlant), instead of shrinking growth back to 0.88 and
      // regrowing it, which popped visibly on every such beat.
      // Merged grows carry their summed step, earning that many beats.
      from = held;
      to = 1;
      plant.animTierFrom = plant.tier;
      const beats = Math.min(
        3,
        Math.max(1, Math.round((event.step ?? growStepFor(plant)) / 0.2)),
      );
      plant.tier = Math.min(1.85, plant.tier + tierBoostFor(plant) * beats);
      if (event.bloom === true && plant.openedAt === null) {
        plant.openedAt = this.reduced ? 0 : now;
        plant.bloomPending = false;
      }
    } else {
      from = held;
      const step = event.step ?? growStepFor(plant);
      to = Math.min(1, targetOf(plant), held + step);
      if (event.bloom === true && to >= 0.9 && plant.openedAt === null) {
        plant.openedAt = this.reduced ? 0 : now;
        plant.bloomPending = false;
      }
      if (to <= from + EPS) {
        return false;
      }
    }
    const duration = this.reduced
      ? 0
      : segmentDurationMs(from, to, plant.seed, event.kind === "sprout");
    plant.animFrom = from;
    plant.animTo = to;
    plant.animStartAt = now;
    plant.animDurationMs = duration;
    this.active.set(plant.id, {
      event,
      plantId: plant.id,
      startedAt: now,
      endsAt: now + duration,
    });
    started.push(plant.id);
    if (event.kind === "sprout") {
      this.onSproutStart?.(plant);
    } else {
      this.onGrowStart?.(plant, event);
    }
    return true;
  }

  private finishSegment(
    entry: ActiveEntry,
    now: number,
    lookup: PlantLookup,
    completed: string[],
  ): void {
    this.active.delete(entry.plantId);
    const plant = lookup(entry.plantId);
    if (plant === undefined) {
      return;
    }
    const held = plant.animTo ?? growthOf(plant, now);
    plant.animFrom = held;
    plant.animTo = held;
    plant.animStartAt = undefined;
    plant.animDurationMs = undefined;
    plant.animTierFrom = undefined;
    completed.push(plant.id);
    if (plant.bloomPending === true && held >= 0.9 && plant.openedAt === null) {
      plant.openedAt = this.reduced ? 0 : now;
      plant.bloomPending = false;
    }
    const target = targetOf(plant);
    if (target > held + EPS) {
      const queuedGrow = this.queue.find(
        (event) => event.plantId === plant.id && event.kind === "grow",
      );
      if (queuedGrow === undefined) {
        // Append, fairness first: the chain waits its turn behind
        // sprouts already queued, so new plants stay prompt. It is
        // marked chain so no stagger gap pauses this stem between
        // stages once its turn comes.
        this.queue.push({
          kind: "grow",
          plantId: plant.id,
          step: target - held,
          bloom: plant.bloomPending === true,
          priority: 3,
          enqueuedAt: now,
          chain: true,
          seq: this.seq,
          seed: plant.seed,
        });
        this.seq += 1;
      } else {
        queuedGrow.chain = true;
      }
      return;
    }
    if (held < 1 - EPS) {
      if (
        !this.queue.some((event) => event.plantId === plant.id) &&
        !this.autos.has(plant.id)
      ) {
        this.autos.set(plant.id, now + autoGrowDelayMs(plant.seed));
      }
      return;
    }
    this.onPlantGrown?.(plant);
  }
}

/* ------------------------------------------------------------------ */
/* Wither scheduler (garden-wither): deleting words withers their    */
/* plants. Every doomed plant starts fading at once (the batch       */
/* share one clock, so select-all + delete on a full sheet stays     */
/* smooth), but only a capped few at a time earn the full droop,     */
/* staggered like growth starts. The rest fade together in place.    */
/* Deterministic from plant seeds, like growth: same batch, same     */
/* garden. The garden removes each plant when its fade runs out;     */
/* this scheduler only hands out droop slots.                         */
/* ------------------------------------------------------------------ */

/** How many plants may droop at once on a sheet this wide. */
export function witherCapForWidth(sheetWidthPx: number): number {
  return growthCapForWidth(sheetWidthPx);
}

export class WitherScheduler {
  private queue: string[] = [];
  private active = new Map<string, number>();
  private lastStartAt: number | null = null;
  private reduced = false;

  constructor(private opts: { maxConcurrent: number }) {}

  setCap(maxConcurrent: number): void {
    this.opts.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
  }

  get queueLength(): number {
    return this.queue.length;
  }

  get activeCount(): number {
    return this.active.size;
  }

  hasWork(): boolean {
    return this.queue.length > 0 || this.active.size > 0;
  }

  /**
   * Mark a plant withering: its fade clock starts now. It joins the
   * droop queue; `tick` promotes it when a droop slot frees.
   */
  enqueue(plant: Plant, now: number): void {
    if (isWithering(plant)) {
      return;
    }
    plant.witherStartAt = now;
    plant.witherDurationMs = this.reduced ? 0 : witherDurationMs(plant.seed);
    this.queue.push(plant.id);
  }

  enqueueBatch(plants: readonly Plant[], now: number): void {
    for (const plant of plants) {
      this.enqueue(plant, now);
    }
  }

  /** Forget a plant (removed by another path); its slot frees next tick. */
  drop(plantId: string): void {
    this.queue = this.queue.filter((id) => id !== plantId);
    this.active.delete(plantId);
  }

  clear(): void {
    this.queue = [];
    this.active.clear();
    this.lastStartAt = null;
  }

  /**
   * Advance to `now`: retire finished droops, then promote queued
   * plants into free droop slots, staggered by each plant's gap.
   * Plants whose fade already finished leave the queue unpromoted:
   * they faded in place while waiting, which is the batch rule.
   */
  tick(now: number, lookup: PlantLookup): { started: string[] } {
    const started: string[] = [];
    for (const [plantId, endsAt] of [...this.active.entries()]) {
      if (now >= endsAt || lookup(plantId) === undefined) {
        this.active.delete(plantId);
      }
    }
    while (this.active.size < this.opts.maxConcurrent && this.queue.length > 0) {
      const plantId = this.queue[0] as string;
      const plant = lookup(plantId);
      if (plant === undefined || !isWithering(plant) || witherFinished(plant, now)) {
        this.queue.shift();
        continue;
      }
      if (this.lastStartAt !== null && now < this.lastStartAt + startGapMs(plant.seed)) {
        break;
      }
      this.queue.shift();
      plant.witherDroopStartAt = now;
      this.active.set(plantId, now + (plant.witherDurationMs ?? witherDurationMs(plant.seed)));
      this.lastStartAt = now;
      started.push(plantId);
      if (this.reduced) {
        this.active.delete(plantId);
      }
    }
    return { started };
  }
}
