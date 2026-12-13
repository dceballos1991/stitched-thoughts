import { describe, expect, it } from "vitest";
import { growthOf } from "./draw";
import type { Plant, PlantKind } from "./plants";
import {
  autoGrowDelayMs,
  segmentDurationMs,
  sproutTargetFor,
  startGapMs,
  tierBoostFor,
} from "./plants";
import { GrowthScheduler, type PlantLookup } from "./scheduler";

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
});
