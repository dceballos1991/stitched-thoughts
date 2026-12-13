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
  it("voices the growth as one low pad: detuned oscillators in the A2-E3 region over an airy noise bed", () => {
    const ctx = new FakeAudioContext();
    const sources = vi.spyOn(ctx, "createBufferSource");
    const dest = ctx.createGain();
    playRecipe(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, "strand.draw");
    // One airy noise source under the pad (no per-level ticks).
    expect(sources.mock.calls.length).toBe(1);
    const freqs = oscillatorFrequencies("strand.draw");
    // Three pad oscillators, every start pitch on D Dorian and low.
    expect(freqs).toHaveLength(3);
    for (const hz of freqs) {
      expect(DORIAN_HZ.has(hz)).toBe(true);
      expect(hz).toBeLessThanOrEqual(110);
    }
  });

  it("keeps the same pad pitches whatever growth duration is asked for", () => {
    const plain = oscillatorFrequencies("strand.draw");
    const timed = oscillatorFrequencies("strand.draw", { durationMs: 2400 });
    expect(timed).toEqual(plain);
    const clamped = oscillatorFrequencies("strand.draw", { durationMs: 50 });
    expect(clamped).toEqual(plain);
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
