import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMusic, startMusic, type MusicHandle } from "./music";
import { dbToLin, isDorianMidi, midiToFreq } from "./music-theory";

// Minimal fake AudioContext: records every automation event and node
// connection so scheduling, ducking and cleanup can be asserted exactly.
// Gain creation order in the engine: bus, duckGain, fadeGain, wetGain,
// pedalBus, dGain, aGain, then pedal sub-gains. Filter order: duck filter
// first, then per-voice filters.

interface ParamEvent {
  kind: "set" | "linear" | "exponential" | "cancel";
  value: number;
  time: number;
}

class FakeParam {
  value: number;
  events: ParamEvent[] = [];
  constructor(initial = 0) {
    this.value = initial;
  }
  setValueAtTime(value: number, time: number): this {
    this.value = value;
    this.events.push({ kind: "set", value, time });
    return this;
  }
  linearRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.events.push({ kind: "linear", value, time });
    return this;
  }
  exponentialRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.events.push({ kind: "exponential", value, time });
    return this;
  }
  cancelScheduledValues(time: number): this {
    this.events.push({ kind: "cancel", value: this.value, time });
    return this;
  }
}

class FakeNode {
  connections: unknown[] = [];
  disconnectCount = 0;
  connect(dest: unknown): unknown {
    this.connections.push(dest);
    return dest;
  }
  disconnect(): void {
    this.disconnectCount++;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam(1);
}

class FakeFilter extends FakeNode {
  type = "lowpass";
  frequency = new FakeParam(1000);
  Q = new FakeParam(0.7);
}

class FakePanner extends FakeNode {
  pan = new FakeParam(0);
}

class FakeOscillator extends FakeNode {
  type = "sine";
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  onended: (() => void) | null = null;
  startTimes: number[] = [];
  stopTimes: number[] = [];
  start(time: number): void {
    this.startTimes.push(time);
  }
  stop(time: number): void {
    this.stopTimes.push(time);
  }
}

class FakeAudioContext {
  currentTime = 0;
  sampleRate = 44100;
  destination = new FakeNode();
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  oscillators: FakeOscillator[] = [];
  createGain(): FakeGain {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }
  createBiquadFilter(): FakeFilter {
    const node = new FakeFilter();
    this.filters.push(node);
    return node;
  }
  createStereoPanner(): FakePanner {
    return new FakePanner();
  }
  createOscillator(): FakeOscillator {
    const node = new FakeOscillator();
    this.oscillators.push(node);
    return node;
  }
}

function startWithFake(): { ctx: FakeAudioContext; handle: MusicHandle } {
  const ctx = new FakeAudioContext();
  const out = new FakeNode();
  const room = new FakeNode();
  const handle = startMusic(
    ctx as unknown as AudioContext,
    out as unknown as AudioNode,
    room as unknown as AudioNode,
  );
  return { ctx, handle };
}

function advance(ctx: FakeAudioContext, toSec: number): void {
  const step = 0.2;
  for (let t = ctx.currentTime + step; t <= toSec + 1e-9; t += step) {
    ctx.currentTime = t;
    vi.advanceTimersByTime(step * 1000);
  }
  ctx.currentTime = toSec;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("startMusic scheduling", () => {
  it("schedules onsets at least 4 s apart, every pitch in D Dorian", () => {
    const { ctx, handle } = startWithFake();
    advance(ctx, 120);

    const started = ctx.oscillators.filter((o) => o.startTimes.length > 0);
    // First four oscillators are the always-on pedal (D2, D3, A2, A3).
    const pedalFreqs = [38, 50, 45, 57].map(midiToFreq);
    const pedal = ctx.oscillators.slice(0, 4);
    expect(pedal.map((o) => o.frequency.value)).toEqual(pedalFreqs);
    expect(pedal.every((o) => o.startTimes[0] === 0)).toBe(true);

    const onsetTimes = [...new Set(started.map((o) => o.startTimes[0]).filter((t) => t > 0.1))].sort(
      (a, b) => a - b,
    );
    expect(onsetTimes.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < onsetTimes.length; i++) {
      expect(onsetTimes[i] - onsetTimes[i - 1]).toBeGreaterThanOrEqual(4);
    }
    // At each onset, at least one oscillator carries a Dorian pitch
    // (the FM modulator and harmonic partials are timbre, not pitch).
    for (const t of onsetTimes) {
      const atOnset = started.filter((o) => o.startTimes[0] === t);
      const hasDorianPitch = atOnset.some((o) => {
        const midi = Math.round(69 + 12 * Math.log2(o.frequency.value / 440));
        return Math.abs(midiToFreq(midi) - o.frequency.value) < 0.6 && isDorianMidi(midi);
      });
      expect(hasDorianPitch).toBe(true);
    }
    handle.stop();
  });

  it("disconnects a finished voice's nodes when its oscillators end", () => {
    const { ctx, handle } = startWithFake();
    advance(ctx, 60);
    const voiceOscs = ctx.oscillators.filter(
      (o) => o.startTimes[0] !== undefined && o.startTimes[0] > 0.1,
    );
    expect(voiceOscs.length).toBeGreaterThanOrEqual(2);
    for (const osc of voiceOscs.slice(0, 2)) osc.onended?.();
    expect(voiceOscs[0].disconnectCount).toBeGreaterThan(0);
    handle.stop();
  });

  it("setHidden stops scheduling and resumes cleanly", () => {
    const { ctx, handle } = startWithFake();
    advance(ctx, 30);
    handle.setHidden(true);
    const countAtHide = ctx.oscillators.length;
    advance(ctx, 75);
    expect(ctx.oscillators.length).toBe(countAtHide);

    handle.setHidden(false);
    advance(ctx, 400); // long enough for any random rest to end
    expect(ctx.oscillators.length).toBeGreaterThan(countAtHide);
    handle.stop();
  });
});

describe("ducking", () => {
  it("typing duck: -7 dB and 2400->1700 Hz within 300 ms, release ramp starts at duck(false)", () => {
    const { ctx, handle } = startWithFake();
    const duckGain = ctx.gains[1];
    const duckFilter = ctx.filters[0];

    ctx.currentTime = 5;
    handle.duck("typing", true);
    const gainRamp = duckGain.gain.events.find((e) => e.kind === "linear");
    expect(gainRamp?.value).toBeCloseTo(dbToLin(-7), 4);
    expect(gainRamp?.time).toBeCloseTo(5.3, 6);
    const filterRamp = duckFilter.frequency.events.find(
      (e) => e.kind === "linear" && e.value === 1700,
    );
    expect(filterRamp?.time).toBeCloseTo(5.3, 6);

    ctx.currentTime = 20;
    handle.duck("typing", false);
    const releaseRamp = duckGain.gain.events.filter((e) => e.kind === "linear").at(-1);
    expect(releaseRamp?.value).toBeCloseTo(1, 6);
    expect(releaseRamp?.time).toBeCloseTo(20.6, 6);
    const filterRelease = duckFilter.frequency.events.filter((e) => e.kind === "linear").at(-1);
    expect(filterRelease?.value).toBe(2400);
    expect(filterRelease?.time).toBeCloseTo(20.6, 6);
    handle.stop();
  });

  it("sheet duck: a further -3 dB", () => {
    const { ctx, handle } = startWithFake();
    ctx.currentTime = 3;
    handle.duck("sheet", true);
    const ramp = ctx.gains[1].gain.events.filter((e) => e.kind === "linear").at(-1);
    expect(ramp?.value).toBeCloseTo(dbToLin(-3), 4);

    ctx.currentTime = 6;
    handle.duck("typing", true);
    const combined = ctx.gains[1].gain.events.filter((e) => e.kind === "linear").at(-1);
    expect(combined?.value).toBeCloseTo(dbToLin(-7) * dbToLin(-3), 4);
    handle.stop();
  });
});

describe("events and stop", () => {
  it("thread-knotted sounds one quiet B4", () => {
    const { ctx, handle } = startWithFake();
    ctx.currentTime = 5;
    handle.event("thread-knotted");
    const b4 = ctx.oscillators.find(
      (o) => o.startTimes[0] !== undefined && Math.abs(o.frequency.value - midiToFreq(71)) < 0.01,
    );
    expect(b4).toBeDefined();
    expect(b4?.startTimes[0]).toBeCloseTo(5.08, 6);
    handle.stop();
  });

  it("stop fades out, stops the pedal, and disconnects the master chain", () => {
    const { ctx, handle } = startWithFake();
    ctx.currentTime = 10;
    handle.stop(200);
    const fadeRamp = ctx.gains[2].gain.events.filter((e) => e.kind === "linear").at(-1);
    expect(fadeRamp?.value).toBe(0);
    expect(fadeRamp?.time).toBeCloseTo(10.2, 6);
    for (const osc of ctx.oscillators.slice(0, 4)) {
      expect(osc.stopTimes.length).toBeGreaterThan(0);
    }
    vi.advanceTimersByTime(1000);
    expect(ctx.gains[2].disconnectCount).toBeGreaterThan(0);
    expect(ctx.gains[0].disconnectCount).toBeGreaterThan(0);
    // Second stop is a no-op.
    const stopsBefore = ctx.oscillators[0].stopTimes.length;
    handle.stop(200);
    expect(ctx.oscillators[0].stopTimes.length).toBe(stopsBefore);
  });

  it("exposes renderMusic for offline checks", () => {
    expect(typeof renderMusic).toBe("function");
  });
});
