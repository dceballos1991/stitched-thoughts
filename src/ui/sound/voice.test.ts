import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SoundEngine } from "./engine";
import { FakeAudioContext, installFakeAudioContext } from "./fake-audio.test-util";

describe("SoundEngine brush voice", () => {
  let restore: () => void;
  const engines: SoundEngine[] = [];

  beforeEach(() => {
    restore = installFakeAudioContext();
  });

  afterEach(() => {
    engines.splice(0).forEach((engine) => engine.dispose());
    restore();
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  });

  function engine(): SoundEngine {
    const created = new SoundEngine();
    engines.push(created);
    return created;
  }

  it("stays silent before a gesture and creates no context", () => {
    const sound = engine();
    expect(sound.startVoice("hand.brush")).toBeNull();
    expect(FakeAudioContext.instances).toBe(0);
    expect(sound.hasContext).toBe(false);
  });

  it("starts one voice, drives it, and frees the slot on stop", () => {
    const sound = engine();
    sound.unlock();
    const voice = sound.startVoice("hand.brush");
    expect(voice).not.toBeNull();
    /* At most one brush voice at a time. */
    expect(sound.startVoice("hand.brush")).toBeNull();

    expect(() => voice?.update({ speed: 120, pressure: 0.7, load: 0.8 })).not.toThrow();
    expect(() => voice?.update({ speed: 0 })).not.toThrow();
    /* Out-of-range drawing state is clamped, never fatal. */
    expect(() => voice?.update({ speed: Number.NaN, pressure: 9, load: -1 })).not.toThrow();
    expect(() => voice?.update({ speed: -50, pressure: -1, load: 4 })).not.toThrow();

    voice?.stop();
    expect(() => voice?.stop()).not.toThrow();
    expect(() => voice?.update({ speed: 200, load: 0.5 })).not.toThrow();

    const next = sound.startVoice("hand.brush");
    expect(next).not.toBeNull();
    next?.stop();
  });

  it("plays nothing while the setting is off and stops a running voice when turned off", () => {
    const sound = engine();
    sound.unlock();
    sound.setSetting("off");
    expect(sound.startVoice("hand.brush")).toBeNull();

    sound.setSetting("sounds");
    const voice = sound.startVoice("hand.brush");
    expect(voice).not.toBeNull();
    sound.setSetting("off");
    /* The running voice was stopped: its slot is free once sound returns. */
    sound.setSetting("sounds");
    const again = sound.startVoice("hand.brush");
    expect(again).not.toBeNull();
    again?.stop();
  });

  it("plays nothing while the tab is hidden and auto-stops on hiding", () => {
    const sound = engine();
    sound.unlock();
    sound.scheduler.setHidden(true);
    expect(sound.startVoice("hand.brush")).toBeNull();
    sound.scheduler.setHidden(false);

    const voice = sound.startVoice("hand.brush");
    expect(voice).not.toBeNull();

    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new window.Event("visibilitychange"));

    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new window.Event("visibilitychange"));
    /* Auto-stop freed the single-voice slot. */
    const again = sound.startVoice("hand.brush");
    expect(again).not.toBeNull();
    again?.stop();
  });

  it("stays silent after dispose", () => {
    const sound = engine();
    sound.unlock();
    const voice = sound.startVoice("hand.brush");
    expect(voice).not.toBeNull();
    sound.dispose();
    expect(sound.startVoice("hand.brush")).toBeNull();
    expect(() => voice?.stop()).not.toThrow();
  });
});
