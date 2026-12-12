// "Dorian Room" — generative background music (docs/SOUND.md, binding).
// Pure Web Audio, no samples: a D pedal crossfading toward A over minutes,
// a soft FM middle voice, a sine high voice, all in D Dorian through one
// shared room. The engine agent owns the buses and calls startMusic; this
// module only schedules into the `out` (music bus) and `room` (convolver
// input) nodes it is handed. Musical rules live in ./music-theory.

import {
  type ChordId,
  HIGH_MAX_MIDI,
  HIGH_MIN_MIDI,
  MIN_ONSET_GAP_SEC,
  createMarkovState,
  createSeededRng,
  dbToLin,
  evolutionAt,
  fExcludedAt,
  firstOnsetDelay,
  midiToFreq,
  middleFilterAt,
  nextChord,
  pedalAmpLfoAt,
  pedalMixAt,
  sampleGapSec,
  chooseMidi,
  type MarkovState,
} from "./music-theory";

export type MusicHandle = {
  stop(fadeMs?: number): void;
  duck(reason: "typing" | "sheet", active: boolean): void;
  event(name: "thread-knotted"): void;
  setHidden(hidden: boolean): void;
};

// --- Levels and behaviour constants (composer proposal) --------------------
const PEDAL_PEAK = dbToLin(-28); // pedal re music bus
const MIDDLE_PEAK = dbToLin(-16); // soft FM voice
const HIGH_PEAK = dbToLin(-22); // sine high voice
const KNOT_B4_PEAK = dbToLin(-26); // the one quiet B4 after a knot
const WET_SEND = dbToLin(-10); // every voice feeds the shared room
const B4_MIDI = 71; // 493.88 Hz

const FADE_IN_SEC = 2.5;
const STOP_FADE_SEC_DEFAULT = 0.8; // stop() default: 800 ms out
const LOOKAHEAD_SEC = 1.0; // schedule this far ahead of ctx.currentTime
const TICK_MS = 200; // lookahead timer cadence (note times always from the audio clock)
const PEDAL_STEP_SEC = 2; // pedal gain steps (ramps between them)

const DUCK_FILTER_HZ = 2400;
const DUCKED_FILTER_HZ = 1700;
const TYPING_DUCK_DB = -7;
const SHEET_DUCK_DB = -3;
const DUCK_ATTACK_SEC = 0.3; // typing duck lands within 300 ms
const DUCK_RELEASE_DELAY_SEC = 1.4; // held this long after duck(false)…
const DUCK_RELEASE_SEC = 0.6; // …then released over this ramp

const D2_MIDI = 38;
const D3_MIDI = 50;
const A2_MIDI = 45;
const A3_MIDI = 57;

interface EngineOptions {
  seed: number;
}

interface EngineCore {
  duck(reason: "typing" | "sheet", active: boolean): void;
  threadKnotted(): void;
  setHidden(hidden: boolean): void;
  scheduleUntil(horizonAbs: number): void;
  finishAt(absTime: number): void;
  stop(fadeMs?: number): void;
  disposeMaster(): void;
  isStopped(): boolean;
}

function readParam(param: AudioParam, fallback: number): number {
  const v = param.value;
  return Number.isFinite(v) ? v : fallback;
}

function disconnectAll(nodes: AudioNode[]): void {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // already disconnected
    }
  }
}

function createEngine(
  ctx: BaseAudioContext,
  out: AudioNode,
  room: AudioNode,
  opts: EngineOptions,
): EngineCore {
  const rngMusic = createSeededRng(opts.seed);
  const rngFx = createSeededRng((opts.seed ^ 0x51ab3f9d) >>> 0);
  const startAbs = ctx.currentTime;
  const markov: MarkovState = createMarkovState(rngMusic, 0);

  // Master chain: voices -> bus -> darkening filter -> duck gain -> fade -> out,
  // with the wet tap after the fade so reverb ducks and fades with the dry.
  const bus = ctx.createGain();
  const duckFilter = ctx.createBiquadFilter();
  duckFilter.type = "lowpass";
  duckFilter.frequency.setValueAtTime(DUCK_FILTER_HZ, startAbs);
  duckFilter.Q.setValueAtTime(0.7, startAbs);
  const duckGain = ctx.createGain();
  duckGain.gain.setValueAtTime(1, startAbs);
  const fadeGain = ctx.createGain();
  fadeGain.gain.setValueAtTime(0, startAbs);
  fadeGain.gain.linearRampToValueAtTime(1, startAbs + FADE_IN_SEC); // fade in 2.5 s
  const wetGain = ctx.createGain();
  wetGain.gain.setValueAtTime(WET_SEND, startAbs);
  bus.connect(duckFilter);
  duckFilter.connect(duckGain);
  duckGain.connect(fadeGain);
  fadeGain.connect(out);
  fadeGain.connect(wetGain);
  wetGain.connect(room);

  // --- Pedal: D (sine + triangle octave) crossfading with A over minutes --
  const pedalBus = ctx.createGain();
  pedalBus.gain.setValueAtTime(PEDAL_PEAK * pedalAmpLfoAt(0), startAbs);
  pedalBus.connect(bus);
  const dGain = ctx.createGain();
  const aGain = ctx.createGain();
  dGain.gain.setValueAtTime(1 - pedalMixAt(0), startAbs);
  aGain.gain.setValueAtTime(pedalMixAt(0), startAbs);
  dGain.connect(pedalBus);
  aGain.connect(pedalBus);

  const pedalOscs: OscillatorNode[] = [];
  const pedalSubGains: GainNode[] = [];
  let pedalEnded = 0;
  const makePedalOsc = (midi: number, type: OscillatorType, level: number, dest: GainNode) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(midiToFreq(midi), startAbs);
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, startAbs);
    osc.connect(g);
    g.connect(dest);
    osc.onended = () => {
      pedalEnded++;
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // already gone
      }
      if (pedalEnded >= pedalOscs.length) disposeMaster();
    };
    osc.start(startAbs);
    pedalOscs.push(osc);
    pedalSubGains.push(g);
    return osc;
  };
  makePedalOsc(D2_MIDI, "sine", 0.85, dGain);
  makePedalOsc(D3_MIDI, "triangle", 0.32, dGain);
  makePedalOsc(A2_MIDI, "sine", 0.85, aGain);
  makePedalOsc(A3_MIDI, "triangle", 0.28, aGain);

  // --- Session state -------------------------------------------------------
  let stopped = false;
  let hidden = false;
  let disposed = false;
  let typingActive = false;
  let sheetActive = false;
  let trackedGain = 1;
  let trackedCutoff = DUCK_FILTER_HZ;
  const knotTimesSec: number[] = [];
  let lastOnsetAbs = startAbs - 1000;
  let nextOnsetAbs = startAbs + firstOnsetDelay(rngMusic);
  let nextPedalStepAbs = startAbs + PEDAL_STEP_SEC;

  function disposeMaster(): void {
    if (disposed) return;
    disposed = true;
    // Only our own nodes: `out` and `room` belong to the engine agent.
    disconnectAll([fadeGain, wetGain, duckGain, duckFilter, bus, pedalBus, dGain, aGain, ...pedalSubGains]);
  }

  function makePanner(atAbs: number): AudioNode {
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime((rngFx() - 0.5) * 0.3, atAbs);
      return panner;
    }
    return ctx.createGain();
  }

  // Wire a finished-on-its-own voice so every node disconnects at its end:
  // nothing leaks over a 30-minute session.
  function finishVoice(oscs: OscillatorNode[], nodes: AudioNode[], endAbs: number): void {
    let ended = 0;
    for (const osc of oscs) {
      osc.onended = () => {
        ended++;
        if (ended >= oscs.length) disconnectAll([...oscs, ...nodes]);
      };
      try {
        osc.stop(endAbs + 0.1);
      } catch {
        // already stopped
      }
    }
  }

  function buildMiddle(tAbs: number, midi: number): void {
    const rel = tAbs - startAbs;
    const freq = midiToFreq(midi);
    const attack = 0.8 + rngFx() * 1.0; // 800-1800 ms
    const decay = 4 + rngFx() * 3; // 4-7 s
    const release = 3;
    const index0 = 1.0 + rngFx() * 0.3; // FM index 1.2 -> 0.3 across the note
    const peak =
      MIDDLE_PEAK * dbToLin((rngFx() - 0.5) * 2) * (1 + 0.1 * Math.sin(2 * Math.PI * 0.13 * rel));

    const carrier = ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.setValueAtTime(freq, tAbs);
    carrier.detune.setValueAtTime((rngFx() - 0.5) * 8, tAbs);

    const modulator = ctx.createOscillator();
    modulator.type = "sine";
    const modFreq = 2.76 * freq;
    modulator.frequency.setValueAtTime(modFreq, tAbs);
    const modDepth = ctx.createGain();
    modDepth.gain.setValueAtTime(index0 * modFreq, tAbs);
    modDepth.gain.exponentialRampToValueAtTime(0.3 * modFreq, tAbs + attack + decay);
    modulator.connect(modDepth);
    modDepth.connect(carrier.frequency);

    const env = ctx.createGain();
    const sustain = peak * 0.62;
    env.gain.setValueAtTime(0, tAbs);
    env.gain.linearRampToValueAtTime(peak, tAbs + attack);
    env.gain.exponentialRampToValueAtTime(sustain, tAbs + attack + decay);
    env.gain.setValueAtTime(sustain, tAbs + attack + decay + 1);
    env.gain.linearRampToValueAtTime(0, tAbs + attack + decay + 1 + release);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(middleFilterAt(rel), tAbs);
    filter.Q.setValueAtTime(0.7, tAbs);

    const panner = makePanner(tAbs);
    carrier.connect(env);
    env.connect(filter);
    filter.connect(panner);
    panner.connect(bus);

    const endAbs = tAbs + attack + decay + 1 + release;
    carrier.start(tAbs);
    modulator.start(tAbs);
    finishVoice([carrier, modulator], [modDepth, env, filter, panner], endAbs);
  }

  function buildHigh(
    tAbs: number,
    midi: number,
    voiceOpts: { peak?: number; attack?: number; decay?: number; release?: number } = {},
  ): void {
    const freq = midiToFreq(midi);
    const attack = voiceOpts.attack ?? 1.2;
    const decay = voiceOpts.decay ?? 6 + rngFx() * 4; // 6-10 s
    const release = voiceOpts.release ?? 2.5;
    const peak = voiceOpts.peak ?? HIGH_PEAK;

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, tAbs);
    osc.detune.setValueAtTime((rngFx() - 0.5) * 6, tAbs);

    const harmonic = ctx.createOscillator();
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(freq * 2, tAbs);
    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.18, tAbs);
    harmonic.connect(harmonicGain);

    const env = ctx.createGain();
    const sustain = peak * 0.55;
    env.gain.setValueAtTime(0, tAbs);
    env.gain.linearRampToValueAtTime(peak, tAbs + attack);
    env.gain.exponentialRampToValueAtTime(sustain, tAbs + attack + decay);
    env.gain.setValueAtTime(sustain, tAbs + attack + decay + 1);
    env.gain.linearRampToValueAtTime(0, tAbs + attack + decay + 1 + release);

    osc.connect(env);
    harmonicGain.connect(env);

    const panner = makePanner(tAbs);
    env.connect(panner);
    panner.connect(bus);

    const endAbs = tAbs + attack + decay + 1 + release;
    osc.start(tAbs);
    harmonic.start(tAbs);
    finishVoice([osc, harmonic], [harmonicGain, env, panner], endAbs);
  }

  // --- Scheduling ----------------------------------------------------------
  function schedulePedalStep(tAbs: number): void {
    const rel = tAbs - startAbs;
    const mixA = pedalMixAt(rel, knotTimesSec);
    dGain.gain.linearRampToValueAtTime(1 - mixA, tAbs);
    aGain.gain.linearRampToValueAtTime(mixA, tAbs);
    pedalBus.gain.linearRampToValueAtTime(PEDAL_PEAK * pedalAmpLfoAt(rel), tAbs);
  }

  function anchorPedal(nowAbs: number): void {
    const rel = nowAbs - startAbs;
    const mixA = pedalMixAt(rel, knotTimesSec);
    dGain.gain.cancelScheduledValues(nowAbs);
    aGain.gain.cancelScheduledValues(nowAbs);
    pedalBus.gain.cancelScheduledValues(nowAbs);
    dGain.gain.setValueAtTime(1 - mixA, nowAbs);
    aGain.gain.setValueAtTime(mixA, nowAbs);
    pedalBus.gain.setValueAtTime(PEDAL_PEAK * pedalAmpLfoAt(rel), nowAbs);
  }

  function scheduleOnset(tAbs: number): void {
    const rel = tAbs - startAbs;
    // A sheet halves the onsets: thinning here (not in the gap draw) so the
    // halving applies even when the gap was drawn before the sheet opened.
    if (sheetActive && rngMusic() < 0.5) {
      nextOnsetAbs = tAbs + sampleGapSec(rngMusic, rel);
      return;
    }
    const chord: ChordId = nextChord(markov, rngMusic, rel);
    const phase = evolutionAt(rel);
    const excludeF = fExcludedAt(rel, knotTimesSec);
    let voice: "middle" | "high" = "middle";
    if (phase.allowHigh && rngMusic() < phase.highProbability) voice = "high";
    const [minMidi, maxMidi] =
      voice === "high" ? [HIGH_MIN_MIDI, HIGH_MAX_MIDI] : [phase.middleMinMidi, phase.middleMaxMidi];
    let midi = chooseMidi(chord, rngMusic, minMidi, maxMidi, excludeF);
    if (midi === null && voice === "high") {
      voice = "middle";
      midi = chooseMidi(chord, rngMusic, phase.middleMinMidi, phase.middleMaxMidi, excludeF);
    }
    if (midi !== null) {
      if (voice === "high") buildHigh(tAbs, midi);
      else buildMiddle(tAbs, midi);
    }
    lastOnsetAbs = tAbs;
    nextOnsetAbs = tAbs + sampleGapSec(rngMusic, rel);
  }

  function scheduleUntil(horizonAbs: number): void {
    if (stopped || hidden) return;
    const nowAbs = ctx.currentTime;
    // Long timer throttling (or a hidden gap) can leave pedal steps behind:
    // re-anchor at the audio clock instead of bursting catch-up ramps.
    if (nextPedalStepAbs < nowAbs - 0.01 && nowAbs > startAbs + PEDAL_STEP_SEC) {
      anchorPedal(nowAbs);
      nextPedalStepAbs = nowAbs + PEDAL_STEP_SEC;
    }
    let guard = 0;
    while (nextOnsetAbs <= horizonAbs && guard < 10000) {
      guard++;
      scheduleOnset(nextOnsetAbs);
    }
    while (nextPedalStepAbs <= horizonAbs) {
      schedulePedalStep(nextPedalStepAbs);
      nextPedalStepAbs += PEDAL_STEP_SEC;
    }
  }

  // --- Ducking: withdraw, do not stop --------------------------------------
  function duckTargetGain(): number {
    let g = 1;
    if (typingActive) g *= dbToLin(TYPING_DUCK_DB); // -7 dB while typing
    if (sheetActive) g *= dbToLin(SHEET_DUCK_DB); // -3 dB under a sheet
    return g;
  }

  function rampDuckGain(target: number, rampSec: number, holdUntilAbs?: number): void {
    const now = ctx.currentTime;
    const param = duckGain.gain;
    const cur = readParam(param, trackedGain);
    param.cancelScheduledValues(now);
    param.setValueAtTime(cur, now);
    if (holdUntilAbs !== undefined) param.setValueAtTime(cur, holdUntilAbs);
    param.linearRampToValueAtTime(target, (holdUntilAbs ?? now) + rampSec);
    trackedGain = target;
  }

  function rampDuckFilter(target: number, rampSec: number, holdUntilAbs?: number): void {
    const now = ctx.currentTime;
    const param = duckFilter.frequency;
    const cur = readParam(param, trackedCutoff);
    param.cancelScheduledValues(now);
    param.setValueAtTime(cur, now);
    if (holdUntilAbs !== undefined) param.setValueAtTime(cur, holdUntilAbs);
    param.linearRampToValueAtTime(target, (holdUntilAbs ?? now) + rampSec);
    trackedCutoff = target;
  }

  function duck(reason: "typing" | "sheet", active: boolean): void {
    if (stopped) return;
    const now = ctx.currentTime;
    if (reason === "typing") {
      if (typingActive === active) return;
      typingActive = active;
      if (active) {
        // -7 dB and 2400 -> 1700 Hz within 300 ms.
        rampDuckGain(duckTargetGain(), DUCK_ATTACK_SEC);
        rampDuckFilter(DUCKED_FILTER_HZ, DUCK_ATTACK_SEC);
      } else {
        // Release 1.4 s after duck(false), then ramp back.
        const releaseAt = now + DUCK_RELEASE_DELAY_SEC;
        rampDuckGain(duckTargetGain(), DUCK_RELEASE_SEC, releaseAt);
        rampDuckFilter(DUCK_FILTER_HZ, DUCK_RELEASE_SEC, releaseAt);
      }
    } else {
      if (sheetActive === active) return;
      sheetActive = active;
      rampDuckGain(duckTargetGain(), 0.4);
    }
  }

  // --- Events and visibility -------------------------------------------------
  function threadKnotted(): void {
    if (stopped) return;
    const now = ctx.currentTime;
    const rel = now - startAbs;
    knotTimesSec.push(rel); // F leaves the field for 45 s; pedalMixAt heads to A
    if (!hidden) {
      const tAbs = now + 0.08;
      buildHigh(tAbs, B4_MIDI, { peak: KNOT_B4_PEAK, attack: 0.6, decay: 3 + rngFx() * 2, release: 2 });
      lastOnsetAbs = tAbs;
      if (nextOnsetAbs < tAbs + MIN_ONSET_GAP_SEC) nextOnsetAbs = tAbs + MIN_ONSET_GAP_SEC;
    }
  }

  function setHidden(value: boolean): void {
    if (stopped || hidden === value) return;
    hidden = value;
    if (!value) {
      // Resume cleanly: no catch-up burst, spacing still honoured.
      const now = ctx.currentTime;
      if (nextOnsetAbs < now + 0.25) {
        nextOnsetAbs = Math.max(now + 0.5, lastOnsetAbs + MIN_ONSET_GAP_SEC);
      }
      anchorPedal(now);
      nextPedalStepAbs = now + PEDAL_STEP_SEC;
    }
  }

  // --- Stop / finish ---------------------------------------------------------
  function stop(fadeMs = STOP_FADE_SEC_DEFAULT * 1000): void {
    if (stopped) return;
    stopped = true;
    const now = ctx.currentTime;
    const fadeSec = Math.max(0, fadeMs / 1000);
    const param = fadeGain.gain;
    const cur = readParam(param, 1);
    param.cancelScheduledValues(now);
    param.setValueAtTime(cur, now);
    param.linearRampToValueAtTime(0, now + fadeSec);
    for (const osc of pedalOscs) {
      try {
        osc.stop(now + fadeSec + 0.1);
      } catch {
        // already stopped
      }
    }
    // Master nodes disconnect from the pedal onended handlers (or the
    // caller's fallback timer); sounding voices end and disconnect alone.
  }

  function finishAt(absTime: number): void {
    if (stopped) return;
    stopped = true;
    const fadeStart = Math.max(startAbs, absTime - STOP_FADE_SEC_DEFAULT);
    const rel = fadeStart - startAbs;
    const valueAtFade = Math.min(1, Math.max(0, rel / FADE_IN_SEC));
    fadeGain.gain.setValueAtTime(valueAtFade, fadeStart);
    fadeGain.gain.linearRampToValueAtTime(0, absTime);
    for (const osc of pedalOscs) {
      try {
        osc.stop(absTime + 0.05);
      } catch {
        // already stopped
      }
    }
  }

  return {
    duck,
    threadKnotted,
    setHidden,
    scheduleUntil,
    finishAt,
    stop,
    disposeMaster,
    isStopped: () => stopped,
  };
}

// --- Public entry point ------------------------------------------------------
// Lookahead scheduling: a timer only decides *when to schedule ahead*; every
// note time comes from ctx.currentTime plus the planned offset, so timer
// cadence never drifts the music.
export function startMusic(ctx: AudioContext, out: AudioNode, room: AudioNode): MusicHandle {
  const seed = (Math.random() * 0xffffffff) >>> 0;
  const engine = createEngine(ctx, out, room, { seed });

  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let hidden = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const tick = () => {
    timer = null;
    if (stopped || hidden) return;
    engine.scheduleUntil(ctx.currentTime + LOOKAHEAD_SEC);
    timer = setTimeout(tick, TICK_MS);
  };

  engine.scheduleUntil(ctx.currentTime + LOOKAHEAD_SEC);
  timer = setTimeout(tick, TICK_MS);

  return {
    stop(fadeMs?: number) {
      if (stopped) return;
      stopped = true;
      clearTimer();
      const fade = fadeMs ?? STOP_FADE_SEC_DEFAULT * 1000;
      engine.stop(fade);
      // Fallback cleanup if a pedal onended never arrives; idempotent.
      setTimeout(() => engine.disposeMaster(), fade + 200);
    },
    duck(reason, active) {
      engine.duck(reason, active);
    },
    event(name) {
      if (name === "thread-knotted") engine.threadKnotted();
    },
    setHidden(value) {
      if (stopped || hidden === value) return;
      hidden = value;
      engine.setHidden(value);
      if (value) {
        clearTimer(); // stops scheduling; resumes cleanly below
      } else {
        engine.scheduleUntil(ctx.currentTime + LOOKAHEAD_SEC);
        timer = setTimeout(tick, TICK_MS);
      }
    },
  };
}

// --- Offline render for checks ----------------------------------------------
// The live room belongs to the engine agent; renders get an equivalent one:
// 3.4 s decorrelated stereo noise, decay power 2.2, 22 ms pre-delay, tail
// low-passed at 3200 Hz (via a dulling one-pole in the impulse itself).
function createRenderRoom(ctx: BaseAudioContext, destination: AudioNode): GainNode {
  const input = ctx.createGain();
  input.gain.setValueAtTime(1, ctx.currentTime);

  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * 3.4);
  const preDelay = Math.floor(sampleRate * 0.022);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const rng = createSeededRng(0x726f6f6d); // "room", fixed so renders repeat
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smoothed = 0;
    for (let i = 0; i < length; i++) {
      if (i < preDelay) {
        data[i] = 0;
        continue;
      }
      const t = (i - preDelay) / Math.max(1, length - preDelay);
      const noise = (rng() * 2 - 1) * Math.pow(1 - t, 2.2);
      smoothed += 0.35 * (noise - smoothed);
      data[i] = smoothed;
    }
  }
  const convolver = ctx.createConvolver();
  convolver.buffer = buffer;
  const tailFilter = ctx.createBiquadFilter();
  tailFilter.type = "lowpass";
  tailFilter.frequency.setValueAtTime(3200, ctx.currentTime);
  tailFilter.Q.setValueAtTime(0.5, ctx.currentTime);
  const tailGain = ctx.createGain();
  tailGain.gain.setValueAtTime(0.55, ctx.currentTime);
  input.connect(convolver);
  convolver.connect(tailFilter);
  tailFilter.connect(tailGain);
  tailGain.connect(destination);
  return input;
}

export interface RenderMusicOptions {
  seed?: number;
  sampleRate?: number;
}

export async function renderMusic(
  seconds: number,
  opts: RenderMusicOptions = {},
): Promise<AudioBuffer> {
  const sampleRate = opts.sampleRate ?? 44100;
  const length = Math.max(1, Math.floor(sampleRate * seconds));
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const out = ctx.createGain();
  out.gain.setValueAtTime(1, ctx.currentTime);
  out.connect(ctx.destination);
  const room = createRenderRoom(ctx, ctx.destination);

  const engine = createEngine(ctx, out, room, { seed: opts.seed ?? 314159 });
  const startAbs = ctx.currentTime;
  // No timer in an offline render: schedule the whole span up front.
  engine.scheduleUntil(startAbs + seconds);
  engine.finishAt(startAbs + seconds);
  return ctx.startRendering();
}
