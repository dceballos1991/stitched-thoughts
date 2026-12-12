import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SOUND_EVENTS } from "@/styles/sound-tokens";
import { SoundEngine, SoundScheduler } from "./engine";
import { FakeAudioContext, installFakeAudioContext } from "./fake-audio.test-util";

function schedulerWithClock() {
  let t = 0;
  const scheduler = new SoundScheduler(() => t);
  return {
    scheduler,
    at(value: number, name: Parameters<SoundScheduler["tryPlay"]>[0], opts?: Parameters<SoundScheduler["tryPlay"]>[1]) {
      t = value;
      return scheduler.tryPlay(name, opts);
    },
  };
}

describe("SoundScheduler gates", () => {
  it("stays silent before a gesture, while off, and in a hidden tab", () => {
    const { scheduler, at } = schedulerWithClock();
    expect(at(0, "type.letter")).toBe(false);
    scheduler.setHasGesture(true);
    expect(at(0, "type.letter")).toBe(true);
    scheduler.setEnabled(false);
    expect(at(1000, "type.letter", { force: true })).toBe(false);
    scheduler.setEnabled(true);
    scheduler.setHidden(true);
    expect(at(2000, "type.letter", { force: true })).toBe(false);
    scheduler.setHidden(false);
    expect(at(3000, "type.letter")).toBe(true);
  });

  it("never plays a knot hover while scrolling", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "knot.hover", { thread: 1, scrolling: true })).toBe(false);
    expect(at(10, "knot.hover", { thread: 1 })).toBe(true);
  });
});

describe("SoundScheduler coalescing and rate limits", () => {
  it("coalesces rapid repeats of the same event", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "type.letter")).toBe(true);
    expect(at(50, "type.letter")).toBe(false);
    expect(at(200, "type.letter")).toBe(true);
  });

  it("shares one lockout across grouped events", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "keep.on")).toBe(true);
    expect(at(100, "keep.off")).toBe(false);
    expect(at(600, "keep.off")).toBe(true);
    expect(at(700, "thread.knot")).toBe(true);
    expect(at(800, "thread.autoknot")).toBe(false);
  });

  it("suppresses each knot hover for 800 ms, per knot", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "knot.hover", { thread: 1 })).toBe(true);
    expect(at(100, "knot.hover", { thread: 1 })).toBe(false);
    expect(at(100, "knot.hover", { thread: 2 })).toBe(true);
    expect(at(900, "knot.hover", { thread: 1 })).toBe(true);
  });

  it("force skips rate limits but not the master gates", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "type.letter")).toBe(true);
    expect(at(10, "type.letter", { force: true })).toBe(true);
    scheduler.setEnabled(false);
    expect(at(20, "type.letter", { force: true })).toBe(false);
  });
});

describe("SoundScheduler priority", () => {
  it("lets one foreground event own the desk by priority", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "stitch.publish")).toBe(true);
    /* typing waits out the publish; the seal outranks it inside the window */
    expect(at(100, "type.letter")).toBe(false);
    expect(at(100, "day.seal")).toBe(true);
    expect(at(200, "knot.hover", { thread: 3 })).toBe(false);
    expect(at(600, "type.letter")).toBe(true);
  });

  it("coalesces notifications to one tug per 5 s window, whatever arrived (sound#8)", () => {
    const { scheduler, at } = schedulerWithClock();
    scheduler.setHasGesture(true);
    expect(at(0, "notify.invited")).toBe(true);
    expect(at(1000, "notify.invited")).toBe(false);
    /* a higher-priority arrival inside the window no longer tugs twice */
    expect(at(1000, "notify.knotted")).toBe(false);
    expect(at(2000, "notify.stitched")).toBe(false);
    expect(at(4999, "notify.knotted")).toBe(false);
    /* after the window, anything may sound again */
    expect(at(5000, "notify.knotted")).toBe(true);
    expect(at(8000, "notify.stitched")).toBe(false);
  });
});

describe("SoundEngine", () => {
  let restore: () => void;
  const engines: SoundEngine[] = [];

  beforeEach(() => {
    restore = installFakeAudioContext();
  });

  afterEach(() => {
    engines.splice(0).forEach((engine) => engine.dispose());
    restore();
  });

  function engine(): SoundEngine {
    const created = new SoundEngine();
    engines.push(created);
    return created;
  }

  it("creates no AudioContext and plays nothing before a gesture", () => {
    const sound = engine();
    expect(sound.play("type.letter")).toBe(false);
    expect(FakeAudioContext.instances).toBe(0);
    expect(sound.hasContext).toBe(false);
  });

  it("plays after unlock, creating the context once", () => {
    const sound = engine();
    expect(sound.unlock()).toBe(true);
    expect(FakeAudioContext.instances).toBe(1);
    expect(sound.play("type.letter")).toBe(true);
    expect(sound.play("type.letter", { force: true })).toBe(true);
    expect(FakeAudioContext.instances).toBe(1);
  });

  it("builds no AudioContext while sound is off, even on a gesture (sound#14)", () => {
    const sound = engine();
    sound.setSetting("off");
    expect(sound.unlock()).toBe(false);
    expect(FakeAudioContext.instances).toBe(0);
    expect(sound.hasContext).toBe(false);
    /* the gesture was recorded, so turning sound on creates the context */
    sound.setSetting("sounds");
    expect(FakeAudioContext.instances).toBe(1);
    expect(sound.play("type.letter")).toBe(true);
  });

  it("loads music lazily and survives rapid off-on cycling with one context (sound#13, perf#11)", async () => {
    const sound = engine();
    sound.unlock();
    sound.setSetting("music");
    sound.setSetting("off");
    sound.setSetting("music");
    sound.unlock();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(FakeAudioContext.instances).toBe(1);
    expect(sound.play("type.letter", { force: true })).toBe(true);
  });

  it("plays nothing while the setting is off or the tab is hidden", () => {
    const sound = engine();
    sound.unlock();
    sound.setSetting("off");
    expect(sound.play("type.letter", { force: true })).toBe(false);
    sound.setSetting("sounds");
    expect(sound.play("type.letter", { force: true })).toBe(true);
    sound.scheduler.setHidden(true);
    expect(sound.play("type.letter", { force: true })).toBe(false);
  });

  it("with reduced motion, knot.hover comes from keyboard focus only", () => {
    const sound = engine();
    sound.unlock();
    sound.setFocusOnlyHover(true);
    expect(sound.play("knot.hover", { thread: 1, via: "hover" })).toBe(false);
    expect(sound.play("knot.hover", { thread: 1, via: "keyboard" })).toBe(true);
    expect(sound.play("knot.hover", { thread: 2, keyboardFocus: true })).toBe(true);
    expect(sound.play("type.letter")).toBe(true);
  });

  it("plays every event in the map", () => {
    const sound = engine();
    sound.unlock();
    for (const name of SOUND_EVENTS) {
      const opts = name === "knot.hover" ? { thread: 4 as const, force: true } : { force: true };
      expect(sound.play(name, opts), name).toBe(true);
    }
  });

  it("stays silent after dispose", () => {
    const sound = engine();
    sound.unlock();
    sound.dispose();
    expect(sound.play("type.letter", { force: true })).toBe(false);
  });
});
