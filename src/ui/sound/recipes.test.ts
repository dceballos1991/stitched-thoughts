import { describe, expect, it, vi } from "vitest";
import { DORIAN_TABLE, type SoundName } from "@/styles/sound-tokens";
import { FakeAudioContext } from "./fake-audio.test-util";
import { playRecipe } from "./recipes";

const DORIAN_HZ = new Set(DORIAN_TABLE.map((note) => note.hz));

/** Every oscillator frequency a recipe sets, captured from the fake context. */
function oscillatorFrequencies(name: SoundName): number[] {
  const ctx = new FakeAudioContext();
  const oscillators: Array<{ frequency: { setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
  const original = ctx.createOscillator.bind(ctx);
  vi.spyOn(ctx, "createOscillator").mockImplementation(() => {
    const node = original();
    oscillators.push(node as unknown as (typeof oscillators)[number]);
    return node;
  });
  const dest = ctx.createGain();
  playRecipe(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, name);
  const freqs: number[] = [];
  for (const osc of oscillators) {
    for (const call of osc.frequency.setValueAtTime.mock.calls) {
      freqs.push(call[0] as number);
    }
  }
  return freqs;
}

describe("strand.draw recipe", () => {
  it("voices the map drawing as layered noise scratches, with no pitched voice to tune", () => {
    const ctx = new FakeAudioContext();
    const sources = vi.spyOn(ctx, "createBufferSource");
    const dest = ctx.createGain();
    playRecipe(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, "strand.draw");
    // Pen scratch, fork rustle and twig ticks: three noise voices.
    expect(sources.mock.calls.length).toBe(3);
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
  ] as SoundName[])("snaps every %s oscillator to D Dorian", (name) => {
    const freqs = oscillatorFrequencies(name);
    expect(freqs.length).toBeGreaterThan(0);
    for (const hz of freqs) {
      expect(DORIAN_HZ.has(hz), `${name} at ${hz}Hz`).toBe(true);
    }
  });
});
