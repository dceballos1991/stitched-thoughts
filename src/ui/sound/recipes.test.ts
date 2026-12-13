import { describe, expect, it, vi } from "vitest";
import { DORIAN_TABLE, type SoundName, type SoundPlayOptions } from "@/styles/sound-tokens";
import { FakeAudioContext } from "./fake-audio.test-util";
import { playRecipe } from "./recipes";

const DORIAN_HZ = new Set(DORIAN_TABLE.map((note) => note.hz));

/** Every oscillator frequency a recipe sets, captured from the fake context. */
function oscillatorFrequencies(name: SoundName, opts?: SoundPlayOptions): number[] {
  const ctx = new FakeAudioContext();
  const oscillators: Array<{ frequency: { setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
  const original = ctx.createOscillator.bind(ctx);
  vi.spyOn(ctx, "createOscillator").mockImplementation(() => {
    const node = original();
    oscillators.push(node as unknown as (typeof oscillators)[number]);
    return node;
  });
  const dest = ctx.createGain();
  playRecipe(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, name, opts);
  const freqs: number[] = [];
  for (const osc of oscillators) {
    for (const call of osc.frequency.setValueAtTime.mock.calls) {
      freqs.push(call[0] as number);
    }
  }
  return freqs;
}

describe("strand.draw recipe", () => {
  it("voices one growth level as a soft pluck over a short brush tick", () => {
    const ctx = new FakeAudioContext();
    const sources = vi.spyOn(ctx, "createBufferSource");
    const dest = ctx.createGain();
    playRecipe(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, "strand.draw");
    // One brush tick under the pluck.
    expect(sources.mock.calls.length).toBe(1);
    const freqs = oscillatorFrequencies("strand.draw");
    expect(freqs).toHaveLength(1);
    expect(DORIAN_HZ.has(freqs[0] as number)).toBe(true);
  });

  it("steps the pluck pitch gently up with the step option", () => {
    const byStep = [0, 1, 2, 3, 4, 5, 6].map((step) => oscillatorFrequencies("strand.draw", { step })[0] as number);
    for (const hz of byStep) {
      expect(DORIAN_HZ.has(hz)).toBe(true);
    }
    for (let i = 1; i < byStep.length; i += 1) {
      expect(byStep[i] as number).toBeGreaterThan(byStep[i - 1] as number);
    }
    // Out of range clamps to the ends.
    expect(oscillatorFrequencies("strand.draw", { step: 99 })[0]).toBe(byStep[6]);
    expect(oscillatorFrequencies("strand.draw", { step: -3 })[0]).toBe(byStep[0]);
  });
});

describe("recipe pitches (sound#16)", () => {
  it.each([
    "type.letter",
    "type.space",
    "type.limit",
    "stitch.publish",
    "day.seal",
    "spool.empty",
    "sound.on",
    "sound.off",
    "toggle.on",
    "toggle.off",
    "hand.dip",
    "notify.stitched",
    "error",
    "keep.on",
    "strand.draw",
  ] as SoundName[])("snaps every %s oscillator to D Dorian", (name) => {
    const freqs = oscillatorFrequencies(name);
    expect(freqs.length).toBeGreaterThan(0);
    for (const hz of freqs) {
      expect(DORIAN_HZ.has(hz), `${name} at ${hz}Hz`).toBe(true);
    }
  });
});
