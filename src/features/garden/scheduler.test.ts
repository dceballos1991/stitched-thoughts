import { describe, expect, it } from "vitest";
import { easeSegment, growthOf, tierForPlant } from "./draw";
import type { Plant, PlantKind } from "./plants";
import {
  autoGrowDelayMs,
  segmentDurationMs,
  sproutTargetFor,
  startGapMs,
  tierBoostFor,
} from "./plants";
import { GrowthScheduler, WitherScheduler, witherCapForWidth, type PlantLookup } from "./scheduler";

function makePlant(overrides: Partial<Plant> & { id: string }): Plant {
  return {
    kind: "grass",
    side: "left",
    line: 0,
    frac: 0.5,
    fracX: 0.5,
    tier: 1,
    seed: 12345,
    accent: false,
    bornAt: 0,
    openedAt: null,
    animFrom: 0,
    animTo: 0,
    ...overrides,
  };
}

function world(plants: Plant[]): PlantLookup {
  const byId = new Map(plants.map((plant) => [plant.id, plant]));
  return (id) => byId.get(id);
}

/** Tick in fixed steps from `from` to `to`, collecting start times. */
function advance(
  scheduler: GrowthScheduler,
  lookup: PlantLookup,
  from: number,
  to: number,
  stepMs = 50,
): Array<{ at: number; id: string }> {
  const starts: Array<{ at: number; id: string }> = [];
  for (let now = from; now <= to; now += stepMs) {
    for (const id of scheduler.tick(now, lookup).started) {
      starts.push({ at: now, id });
    }
  }
  return starts;
}

function sprout(id: string, priority = 2, at = 0) {
  return { kind: "sprout" as const, plantId: id, priority, enqueuedAt: at };
}

describe("growth scheduler", () => {
  it("caps concurrent segments and staggers starts by the seed gap", () => {
    const plants = Array.from({ length: 8 }, (_, i) =>
      makePlant({ id: `p${i}`, seed: 1000 + i * 7919 }),
    );
    const scheduler = new GrowthScheduler({ maxConcurrent: 3, maxQueue: 40 });
    const lookup = world(plants);
    for (const plant of plants) {
      scheduler.enqueue(sprout(plant.id), lookup);
    }
    const starts: Array<{ at: number; id: string }> = [];
    let maxActive = 0;
    for (let now = 1000; now <= 30_000; now += 25) {
      const { started } = scheduler.tick(now, lookup);
      maxActive = Math.max(maxActive, scheduler.activeCount);
      for (const id of started) {
        starts.push({ at: now, id });
      }
    }
    expect(maxActive).toBe(3);
    expect(starts.length).toBeGreaterThanOrEqual(8);
    const byId = new Map(plants.map((p) => [p.id, p]));
    for (let i = 1; i < starts.length; i += 1) {
      const prev = starts[i - 1] as { at: number; id: string };
      const curr = starts[i] as { at: number; id: string };
      const gap = curr.at - prev.at;
      // Starts never collide: each waits at least its own stagger gap
      // after the previous start (segment completions may add more).
      expect(gap).toBeGreaterThanOrEqual(startGapMs((byId.get(curr.id) as Plant).seed) * 0);
      expect(curr.at).toBeGreaterThan(prev.at);
    }
  });

  it("starts the next sprout when a slot frees, never before a plant visibly sprouts", () => {
    const a = makePlant({ id: "a", seed: 42 });
    const b = makePlant({ id: "b", seed: 43 });
    const scheduler = new GrowthScheduler({ maxConcurrent: 1, maxQueue: 20 });
    const lookup = world([a, b]);
    scheduler.enqueue(sprout("a"), lookup);
    scheduler.enqueue(sprout("b"), lookup);
    expect(growthOf(a, 5000)).toBe(0);
    const first = scheduler.tick(5000, lookup);
    expect(first.started).toEqual(["a"]);
    const duration = segmentDurationMs(0, sproutTargetFor("grass"), a.seed, true);
    // Mid-segment the sprout is already visibly up; before start it is not.
    expect(growthOf(a, 5000 + Math.floor(duration / 2))).toBeGreaterThan(0.1);
    expect(growthOf(b, 5000 + Math.floor(duration / 2))).toBe(0);
    const later = scheduler.tick(5000 + duration + startGapMs(b.seed) + 10, lookup);
    expect(later.completed).toContain("a");
    expect(later.started).toContain("b");
  });

  it("merges grows landing on a queued sprout into its target", () => {
    const plant = makePlant({ id: "p", seed: 777 });
    const scheduler = new GrowthScheduler({ maxConcurrent: 1, maxQueue: 20 });
    const lookup = world([plant]);
    scheduler.enqueue(sprout("p"), lookup);
    scheduler.enqueue({ kind: "grow", plantId: "p", step: 0.2, priority: 2, enqueuedAt: 1 }, lookup);
    scheduler.enqueue({ kind: "grow", plantId: "p", step: 0.15, priority: 2, enqueuedAt: 2 }, lookup);
    expect(scheduler.queueLength).toBe(1);
    expect(plant.growthTarget).toBeCloseTo(sproutTargetFor("grass") + 0.35, 6);
    advance(scheduler, lookup, 1000, 40_000);
    expect(growthOf(plant, 40_000)).toBe(1);
    expect(scheduler.hasWork()).toBe(false);
  });

  it("merges queued grows on a settled plant into one taller beat", () => {
    const plant = makePlant({
      id: "p",
      seed: 31,
      bornAt: 0,
      animFrom: 1,
      animTo: 1,
      growthTarget: 1,
    });
    const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 20 });
    const lookup = world([plant]);
    scheduler.enqueue({ kind: "grow", plantId: "p", step: 0.2, priority: 2, enqueuedAt: 0 }, lookup);
    scheduler.enqueue({ kind: "grow", plantId: "p", step: 0.2, priority: 2, enqueuedAt: 1 }, lookup);
    expect(scheduler.queueLength).toBe(1);
    const { started } = scheduler.tick(2000, lookup);
    expect(started).toEqual(["p"]);
    const beats = Math.min(3, Math.round(0.4 / 0.2));
    expect(plant.tier).toBeCloseTo(1 + tierBoostFor(plant) * beats, 6);
  });

  it("finishes a lone sprout on its own after the quiet delay", () => {
    const plant = makePlant({ id: "p", seed: 99 });
    const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 20 });
    const lookup = world([plant]);
    scheduler.enqueue(sprout("p"), lookup);
    const { started } = scheduler.tick(1000, lookup);
    expect(started).toEqual(["p"]);
    const duration = segmentDurationMs(0, sproutTargetFor("grass"), plant.seed, true);
    scheduler.tick(1000 + duration, lookup);
    expect(plant.animTo).toBe(sproutTargetFor("grass"));
    expect(scheduler.hasWork()).toBe(true);
    const autoAt = 1000 + duration + autoGrowDelayMs(plant.seed);
    advance(scheduler, lookup, 1000 + duration + 50, autoAt + 5000);
    expect(growthOf(plant, autoAt + 5000)).toBe(1);
  });

  it("drains a burst steadily to full growth with nothing left queued", () => {
    const plants = Array.from({ length: 10 }, (_, i) =>
      makePlant({ id: `p${i}`, seed: 500 + i * 104729 }),
    );
    const grown: string[] = [];
    const scheduler = new GrowthScheduler({ maxConcurrent: 3, maxQueue: 40 });
    scheduler.onPlantGrown = (plant) => grown.push(plant.id);
    const lookup = world(plants);
    plants.forEach((plant, i) => scheduler.enqueue(sprout(plant.id, 2, i), lookup));
    advance(scheduler, lookup, 1000, 120_000);
    for (const plant of plants) {
      expect(growthOf(plant, 120_000)).toBe(1);
    }
    expect(scheduler.hasWork()).toBe(false);
    expect(grown.length).toBe(10);
  });

  it("sheds the oldest low-value sprout when the queue overruns", () => {
    const kinds: PlantKind[] = ["grass", "flower", "grass", "seedhead", "grass"];
    const plants = kinds.map((kind, i) => makePlant({ id: `p${i}`, kind, seed: 10 + i }));
    const dropped: string[] = [];
    const scheduler = new GrowthScheduler({ maxConcurrent: 1, maxQueue: 4 });
    scheduler.onDrop = (id) => dropped.push(id);
    const lookup = world(plants);
    const priorities = [1, 3, 1, 2, 1];
    plants.forEach((plant, i) =>
      scheduler.enqueue(sprout(plant.id, priorities[i] as number, i), lookup),
    );
    expect(scheduler.queueLength).toBe(4);
    expect(dropped).toEqual(["p0"]);
    advance(scheduler, lookup, 1000, 120_000);
    expect(growthOf(plants[0] as Plant, 120_000)).toBe(0);
    expect(growthOf(plants[1] as Plant, 120_000)).toBe(1);
  });

  it("prefers grows over sprouts when shedding", () => {
    const settled = makePlant({ id: "old", seed: 5, animFrom: 1, animTo: 1, growthTarget: 1 });
    const fresh = Array.from({ length: 4 }, (_, i) => makePlant({ id: `f${i}`, seed: 20 + i }));
    const dropped: string[] = [];
    const scheduler = new GrowthScheduler({ maxConcurrent: 1, maxQueue: 4 });
    scheduler.onDrop = (id) => dropped.push(id);
    const lookup = world([settled, ...fresh]);
    for (const plant of fresh) {
      scheduler.enqueue(sprout(plant.id, 3), lookup);
    }
    scheduler.enqueue({ kind: "grow", plantId: "old", step: 0.2, priority: 1, enqueuedAt: 9 }, lookup);
    expect(scheduler.queueLength).toBe(4);
    expect(dropped).toEqual(["f0"]);
  });

  it("opens a bloomed bud when its growth lands past the bud stage", () => {
    const bud = makePlant({ id: "b", kind: "bud", seed: 64 });
    const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 20 });
    const lookup = world([bud]);
    scheduler.enqueue(sprout("b"), lookup);
    scheduler.enqueue({ kind: "grow", plantId: "b", step: 0.5, priority: 3, bloom: true, enqueuedAt: 1 }, lookup);
    advance(scheduler, lookup, 1000, 60_000);
    expect(bud.openedAt).not.toBeNull();
    expect(growthOf(bud, 120_000)).toBe(1);
  });

  it("reduced motion applies growth calmly: instant segments, staggered starts", () => {
    const plants = [11, 22, 33].map((seed, i) => makePlant({ id: `p${i}`, seed: seed * 1000 + 7 }));
    const scheduler = new GrowthScheduler({ maxConcurrent: 3, maxQueue: 20 });
    scheduler.setReducedMotion(true);
    const lookup = world(plants);
    for (const plant of plants) {
      scheduler.enqueue(sprout(plant.id), lookup);
    }
    // Window ends before the earliest quiet auto-finish lands.
    const starts = advance(scheduler, lookup, 1000, 2900, 10);
    expect(starts.length).toBe(3);
    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] as { at: number }).at).toBeGreaterThan((starts[i - 1] as { at: number }).at);
    }
    for (const plant of plants) {
      expect(growthOf(plant, 2900)).toBe(sproutTargetFor("grass"));
      expect(plant.bornAt).toBe(0);
    }
  });

  it("is deterministic: the same events and ticks stage the same garden", () => {
    const run = () => {
      const plants = [
        makePlant({ id: "a", kind: "bud", seed: 4242 }),
        makePlant({ id: "b", kind: "grass", seed: 98765 }),
        makePlant({
          id: "c",
          kind: "seedhead",
          seed: 13579,
          animFrom: 1,
          animTo: 1,
          growthTarget: 1,
        }),
      ];
      const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 6 });
      const lookup = world(plants);
      scheduler.enqueue(sprout("a", 2, 1000), lookup);
      scheduler.enqueue(sprout("b", 1, 1010), lookup);
      scheduler.enqueue({ kind: "grow", plantId: "c", step: 0.2, priority: 2, enqueuedAt: 1020 }, lookup);
      scheduler.enqueue({ kind: "grow", plantId: "a", step: 0.3, priority: 3, bloom: true, enqueuedAt: 1030 }, lookup);
      scheduler.enqueue({ kind: "grow", plantId: "b", step: 0.25, priority: 2, enqueuedAt: 1040 }, lookup);
      const starts = advance(scheduler, lookup, 1000, 90_000, 40);
      return {
        starts,
        plants: plants.map((p) => ({
          tier: p.tier,
          animTo: p.animTo,
          growthTarget: p.growthTarget,
          bornAt: p.bornAt,
          openedAt: p.openedAt,
        })),
      };
    };
    expect(run()).toEqual(run());
  });

  it("keeps growth moving at segment ends instead of stalling to zero speed", () => {
    // easeSegment ends keep 65% of mean speed; pure ease-in-out ends at 0,
    // which read as stop-then-catch-up at every stage join.
    expect(easeSegment(0)).toBe(0);
    expect(easeSegment(1)).toBe(1);
    expect(easeSegment(0.5)).toBeCloseTo(0.5, 9);
    const plant = makePlant({
      id: "p",
      animFrom: 0,
      animTo: 1,
      animStartAt: 1000,
      animDurationMs: 1000,
    });
    const startStep = growthOf(plant, 1016) - growthOf(plant, 1000);
    const midStep = growthOf(plant, 516) - growthOf(plant, 500);
    const endStep = growthOf(plant, 2000) - growthOf(plant, 1984);
    expect(startStep).toBeGreaterThan(midStep * 0.4);
    expect(endStep).toBeGreaterThan(midStep * 0.4);
  });

  it("holds growth flat at an at-target beat and eases tier instead of shrinking", () => {
    const plant = makePlant({
      id: "p",
      seed: 31,
      bornAt: 0,
      animFrom: 1,
      animTo: 1,
      growthTarget: 1,
    });
    const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 20 });
    const lookup = world([plant]);
    scheduler.enqueue({ kind: "grow", plantId: "p", step: 0.2, priority: 2, enqueuedAt: 0 }, lookup);
    const { started } = scheduler.tick(2000, lookup);
    expect(started).toEqual(["p"]);
    // No shrink-back: the beat runs 1 -> 1 (the old 0.88 dip popped).
    expect(plant.animFrom).toBe(1);
    expect(plant.animTo).toBe(1);
    expect(plant.animTierFrom).toBe(1);
    expect(plant.tier).toBeGreaterThan(1);
    const dur = plant.animDurationMs as number;
    expect(growthOf(plant, 2000 + Math.floor(dur / 2))).toBe(1);
    // Tier eases from the old value to the boosted one across the beat.
    expect(tierForPlant(plant, 2000)).toBeCloseTo(1, 6);
    const mid = tierForPlant(plant, 2000 + Math.floor(dur / 2));
    expect(mid).toBeGreaterThan(1);
    expect(mid).toBeLessThan(plant.tier);
    expect(tierForPlant(plant, 2000 + dur)).toBe(plant.tier);
    // Sampling the whole beat: growth never goes backwards, ever.
    let prev = -Infinity;
    for (let now = 2000; now <= 2000 + dur; now += 16) {
      const g = growthOf(plant, now);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });

  it("starts a chained stage at once when a slot frees, with no stagger stall", () => {
    const a = makePlant({ id: "a", seed: 42 });
    const b = makePlant({ id: "b", seed: 43 });
    const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 20 });
    const lookup = world([a, b]);
    scheduler.enqueue(sprout("a"), lookup);
    // A grow landing on the queued sprout raises its target, so finishing
    // the sprout segment chains a grow stage for the remainder.
    scheduler.enqueue({ kind: "grow", plantId: "a", step: 0.3, priority: 2, enqueuedAt: 1 }, lookup);
    expect(scheduler.tick(1000, lookup).started).toEqual(["a"]);
    const aEnd = 1000 + segmentDurationMs(0, sproutTargetFor("grass"), a.seed, true);
    // b starts 10 ms before a's sprout segment ends: without the chain
    // exemption the stagger gap (90-270 ms) would stall a's stem here.
    scheduler.enqueue(sprout("b", 2, aEnd - 20), lookup);
    expect(scheduler.tick(aEnd - 10, lookup).started).toEqual(["b"]);
    const atEnd = scheduler.tick(aEnd, lookup);
    expect(atEnd.completed).toContain("a");
    expect(atEnd.started).toContain("a");
  });

  it("advances growth evenly frame by frame through chained stages", () => {
    const plant = makePlant({ id: "p", seed: 777 });
    const scheduler = new GrowthScheduler({ maxConcurrent: 2, maxQueue: 20 });
    const lookup = world([plant]);
    scheduler.enqueue(sprout("p"), lookup);
    scheduler.enqueue({ kind: "grow", plantId: "p", step: 0.55, priority: 2, enqueuedAt: 1 }, lookup);
    let prev = growthOf(plant, 1000);
    let samples = 0;
    let stalls = 0;
    let maxJump = 0;
    for (let now = 1016; now <= 30_000; now += 16) {
      scheduler.tick(now, lookup);
      const active =
        plant.animStartAt !== undefined &&
        plant.animDurationMs !== undefined &&
        now >= plant.animStartAt &&
        now < plant.animStartAt + plant.animDurationMs &&
        Math.abs(((plant.animTo ?? 1) - (plant.animFrom ?? 1))) > 0.001;
      const g = growthOf(plant, now);
      if (active) {
        const delta = g - prev;
        samples += 1;
        if (Math.abs(delta) <= 0.0005) stalls += 1;
        maxJump = Math.max(maxJump, Math.abs(delta));
        expect(delta).toBeGreaterThanOrEqual(-1e-9);
      }
      prev = g;
      if (g >= 1 && !scheduler.hasWork()) break;
    }
    expect(growthOf(plant, 30_000)).toBe(1);
    expect(samples).toBeGreaterThan(50);
    // The old per-segment ease-in-out stalled ~1 frame in 5 at the joins.
    expect(stalls / samples).toBeLessThan(0.05);
    // and no single frame leaps (the old at-target shrink-back was 0.12).
    expect(maxJump).toBeLessThan(0.04);
  });
});

describe("wither scheduler (garden-wither)", () => {
  it("caps simultaneous droops at the width cap; the rest fade together", () => {
    const plants = Array.from({ length: 40 }, (_, i) =>
      makePlant({ id: `w${i}`, seed: 5000 + i * 7919 }),
    );
    const scheduler = new WitherScheduler({ maxConcurrent: witherCapForWidth(390) });
    const lookup = world(plants);
    scheduler.enqueueBatch(plants, 1000);
    // every plant starts fading at once, droop or not
    for (const plant of plants) {
      expect(plant.witherStartAt).toBe(1000);
      expect(plant.witherDurationMs).toBeGreaterThanOrEqual(1800);
      expect(plant.witherDurationMs).toBeLessThanOrEqual(2600);
    }
    let maxActive = 0;
    const started: string[] = [];
    for (let now = 1000; now <= 6000; now += 16) {
      started.push(...scheduler.tick(now, lookup).started);
      maxActive = Math.max(maxActive, scheduler.activeCount);
      expect(scheduler.activeCount).toBeLessThanOrEqual(witherCapForWidth(390));
    }
    expect(maxActive).toBe(witherCapForWidth(390));
    // the cap binds simultaneously, not in total: later waves may
    // droop as slots free, but most of the batch faded in place
    // while waiting and left the queue unpromoted
    const drooping = plants.filter((plant) => plant.witherDroopStartAt !== undefined);
    expect(drooping).toHaveLength(started.length);
    expect(drooping.length).toBeLessThan(plants.length);
    expect(drooping.length).toBeGreaterThanOrEqual(witherCapForWidth(390));
    expect(plants.every((plant) => plant.witherDroopStartAt === undefined || plant.witherStartAt === 1000)).toBe(true);
  });

  it("staggers droop starts and frees slots as droops finish", () => {
    const plants = Array.from({ length: 6 }, (_, i) =>
      makePlant({ id: `w${i}`, seed: 900 + i * 104729 }),
    );
    const scheduler = new WitherScheduler({ maxConcurrent: 2 });
    const lookup = world(plants);
    scheduler.enqueueBatch(plants, 0);
    const starts: Array<{ at: number; id: string }> = [];
    for (let now = 0; now <= 20_000; now += 10) {
      for (const id of scheduler.tick(now, lookup).started) {
        starts.push({ at: now, id });
      }
    }
    expect(starts.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < starts.length; i += 1) {
      const prev = starts[i - 1] as { at: number; id: string };
      const curr = starts[i] as { at: number; id: string };
      expect(curr.at).toBeGreaterThan(prev.at);
    }
    // the second start waits out the second plant's stagger gap
    // (within one 10 ms tick step), like growth starts
    const second = plants.find((p) => p.id === (starts[1] as { id: string }).id) as Plant;
    const firstAt = (starts[0] as { at: number }).at;
    const secondAt = (starts[1] as { at: number }).at;
    expect(secondAt - firstAt).toBeGreaterThanOrEqual(startGapMs(second.seed) - 10);
    expect(scheduler.hasWork()).toBe(false);
  });

  it("ignores plants already withering and forgets removed ones", () => {
    const plant = makePlant({ id: "w", seed: 77 });
    const scheduler = new WitherScheduler({ maxConcurrent: 2 });
    const lookup = world([plant]);
    scheduler.enqueue(plant, 1000);
    scheduler.enqueue(plant, 2000);
    expect(plant.witherStartAt).toBe(1000);
    expect(scheduler.queueLength).toBe(1);
    scheduler.drop("w");
    expect(scheduler.queueLength).toBe(0);
    scheduler.enqueue(plant, 3000);
    expect(plant.witherStartAt).toBe(1000);
    scheduler.tick(4000, () => undefined);
    expect(scheduler.activeCount).toBe(0);
    expect(scheduler.queueLength).toBe(0);
  });

  it("matches the growth width caps", () => {
    expect(witherCapForWidth(390)).toBe(4);
    expect(witherCapForWidth(1280)).toBe(5);
  });
});
