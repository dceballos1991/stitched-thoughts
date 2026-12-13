/*
  Foley recipes (docs/sound/foley-proposal.md): every event in the
  SOUND.md map voiced live from a shared noise buffer and oscillators.
  No samples. Filter centres, decays and voice balances below are the
  recipes themselves; bus gains, room sends, priorities and rate
  limits all come from src/styles/sound-tokens.ts. Every play draws
  fresh randomization (centre, decay, gain, pan), and every musical
  pitch is snapped to D Dorian.
*/
import {
  AUTOKNOT_PLUCK_HZ,
  BRUSH_VOICE,
  KNOT_BODY_HZ,
  RANDOMIZATION,
  SOUND_TOKENS,
  THREAD_PITCHES,
  midiToHz,
  snapToDorian,
  type BrushVoiceParams,
  type SoundName,
  type SoundPlayOptions,
} from "@/styles/sound-tokens";
import {
  bloomParams,
  kalimbaFifthHz,
  kalimbaPitchForSeed,
  sproutParams,
  type GardenAmbienceHandle,
  type GardenWindHandle,
} from "./garden";
import { createSeededRng } from "./music-theory";

export type { GardenAmbienceHandle, GardenWindHandle };

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

/** Fresh gain jitter in dB for this play, so no two takes land alike. */
function jitterDb(): number {
  return (Math.random() * 2 - 1) * RANDOMIZATION.gainJitterDb;
}

/** value moved by up to pct percent, either way */
function pct(value: number, percent: number): number {
  return value * (1 + ((Math.random() * 2 - 1) * percent) / 100);
}

/** value moved by up to plusMinus, either way (for ms and Hz offsets) */
function around(value: number, plusMinus: number): number {
  return value + (Math.random() * 2 - 1) * plusMinus;
}

function panJitter(amount: number): number {
  const pan = (Math.random() * 2 - 1) * amount;
  return Math.max(-RANDOMIZATION.maxPan, Math.min(RANDOMIZATION.maxPan, pan));
}

/* Noise buffers are created once per context and reused by every voice. */
const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseBuffers.get(ctx);
  if (cached) {
    return cached;
  }
  const length = Math.floor(ctx.sampleRate * 2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffers.set(ctx, buffer);
  return buffer;
}

interface NoiseVoice {
  /** start offset from the recipe start, ms */
  at?: number;
  type: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  glideMs?: number;
  q?: number;
  attackMs?: number;
  decayMs: number;
  holdMs?: number;
  /** voice level re the recipe output, dB */
  gainDb?: number;
  pan?: number;
}

interface ToneVoice {
  at?: number;
  type?: OscillatorType;
  freq: number;
  freqEnd?: number;
  glideMs?: number;
  attackMs?: number;
  decayMs: number;
  gainDb?: number;
  pan?: number;
}

/**
 * Play one recipe into dest (the UI bus), tapped into room (the shared
 * convolver input) at the event's send level. startAt defaults to now.
 */
export function playRecipe(
  ctx: BaseAudioContext,
  dest: AudioNode,
  room: AudioNode | null,
  name: SoundName,
  opts: SoundPlayOptions = {},
  startAt?: number,
): void {
  const token = SOUND_TOKENS[name];
  const t0 = startAt ?? ctx.currentTime;

  const out = ctx.createGain();
  out.gain.value = dbToLin(token.gainDb + jitterDb());
  out.connect(dest);
  if (token.sendDb !== null && room) {
    const send = ctx.createGain();
    send.gain.value = dbToLin(token.sendDb);
    out.connect(send);
    send.connect(room);
  }

  const panner = (pan: number): AudioNode => {
    if (typeof ctx.createStereoPanner !== "function" || pan === 0) {
      return out;
    }
    const node = ctx.createStereoPanner();
    node.pan.value = pan;
    node.connect(out);
    return node;
  };

  const envelope = (atS: number, attackMs: number, decayMs: number, holdMs: number, peakLin: number): GainNode => {
    const gain = ctx.createGain();
    const attackAt = atS + attackMs / 1000;
    const endAt = attackAt + holdMs / 1000 + decayMs / 1000;
    gain.gain.setValueAtTime(0, atS);
    gain.gain.linearRampToValueAtTime(peakLin, attackAt);
    if (holdMs > 0) {
      gain.gain.setValueAtTime(peakLin, attackAt + holdMs / 1000);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, endAt);
    return gain;
  };

  const noise = (voice: NoiseVoice): void => {
    const start = t0 + (voice.at ?? 0) / 1000;
    const attackMs = voice.attackMs ?? 2;
    const holdMs = voice.holdMs ?? 0;
    const env = envelope(start, attackMs, voice.decayMs, holdMs, dbToLin(voice.gainDb ?? 0));
    env.connect(panner(voice.pan ?? 0));

    const filter = ctx.createBiquadFilter();
    filter.type = voice.type;
    filter.frequency.setValueAtTime(voice.freq, start);
    if (voice.freqEnd !== undefined && voice.glideMs !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(voice.freqEnd, start + voice.glideMs / 1000);
    }
    filter.Q.value = voice.q ?? 1;
    filter.connect(env);

    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx);
    source.loop = true;
    source.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.04;
    source.connect(filter);
    source.start(start, Math.random() * 1.5);
    source.stop(start + (attackMs + holdMs + voice.decayMs) / 1000 + 0.05);
  };

  const tone = (voice: ToneVoice): void => {
    const start = t0 + (voice.at ?? 0) / 1000;
    const attackMs = voice.attackMs ?? 3;
    const env = envelope(start, attackMs, voice.decayMs, 0, dbToLin(voice.gainDb ?? 0));
    env.connect(panner(voice.pan ?? 0));

    const osc = ctx.createOscillator();
    osc.type = voice.type ?? "sine";
    /* Every pitched component lands in D Dorian (sound#16): thumps and
       clicks snap too, so no oscillator in any recipe sits off-key. */
    osc.frequency.setValueAtTime(snapToDorian(voice.freq), start);
    if (voice.freqEnd !== undefined && voice.glideMs !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(snapToDorian(voice.freqEnd), start + voice.glideMs / 1000);
    }
    osc.connect(env);
    osc.start(start);
    osc.stop(start + (attackMs + voice.decayMs) / 1000 + 0.05);
  };

  switch (name) {
    /* Typing: the nib and the desk, tiny and never louder when faster. */
    case "type.letter":
      noise({ type: "bandpass", freq: pct(2600, 15), q: 1.3, attackMs: 2, decayMs: pct(50, 20), pan: panJitter(0.08) });
      tone({ freq: 240, attackMs: 1, decayMs: 25, gainDb: -6 });
      break;
    case "type.space":
      noise({ type: "lowpass", freq: pct(420, 12), q: 0.8, attackMs: 3, decayMs: pct(90, 15), pan: panJitter(0.05) });
      tone({ freq: 160, freqEnd: around(95, 10), glideMs: 70, attackMs: 2, decayMs: 70, gainDb: -4 });
      break;
    case "type.punct":
      noise({ type: "bandpass", freq: pct(4000, 18), q: 2.2, attackMs: 1, decayMs: pct(28, 25), pan: panJitter(0.12) });
      break;
    case "type.newline":
      noise({ type: "bandpass", freq: 900, freqEnd: pct(2400, 10), q: 1.6, glideMs: 140, attackMs: 20, decayMs: 160 });
      noise({ type: "highpass", freq: 3000, q: 1, attackMs: 4, decayMs: 20, gainDb: -6 });
      break;
    case "type.erase":
      noise({ type: "bandpass", freq: pct(1050, 20), q: 1.1, attackMs: 8, decayMs: pct(130, 20) });
      break;
    case "type.limit":
      noise({ type: "lowpass", freq: pct(300, 10), q: 1.2, attackMs: 4, decayMs: pct(110, 15) });
      tone({ freq: 110, attackMs: 3, decayMs: 80, gainDb: -4 });
      break;

    /* Earned moments: rare, and they get the room. */
    case "stitch.publish":
      noise({
        type: "bandpass",
        freq: 600,
        freqEnd: pct(1800, 12),
        q: 1.4,
        glideMs: 220,
        attackMs: 30,
        decayMs: 240,
        pan: 0.1 + panJitter(0.05),
      });
      tone({ freq: around(520, 40), freqEnd: around(430, 40), glideMs: 200, attackMs: 15, decayMs: 200, gainDb: -8 });
      break;
    case "strand.draw": {
      /* The growth pad (founder: "a low-pitch riser pad, atmospheric"):
         three detuned low oscillators (A2/E2 region, all D Dorian)
         swelling slowly as the map grows, gliding up a fifth under a
         lowpass that opens across the growth, a breath of high air
         over it, and a long release with a feedback-delay tail (the
         room send on `out` carries the convolver side). One pad per
         growth; the token's 4.5 s rate limit keeps two from ever
         sounding at once. */
      const durS = Math.min(3, Math.max(1.2, (opts.durationMs ?? 2100) / 1000));
      const attackS = durS * 0.42;
      const releaseAt = t0 + durS;
      const endAt = releaseAt + 1.9;
      const glideEnd = t0 + durS * 0.92;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(300, t0);
      filter.frequency.exponentialRampToValueAtTime(1500, t0 + durS * 0.95);
      filter.Q.value = 0.8;

      const padEnv = ctx.createGain();
      padEnv.gain.setValueAtTime(0, t0);
      padEnv.gain.linearRampToValueAtTime(1, t0 + attackS);
      padEnv.gain.setValueAtTime(1, releaseAt);
      padEnv.gain.exponentialRampToValueAtTime(0.0001, endAt);
      filter.connect(padEnv);
      padEnv.connect(out);

      /* Feedback-delay tail tapped off the pad: quiet repeats that
         outlast the release. Disconnected when the pad ends so no
         silent loop stays wired into the bus. */
      const delay = ctx.createDelay(1);
      delay.delayTime.value = 0.36;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.32;
      const wet = ctx.createGain();
      wet.gain.value = 0.16;
      padEnv.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(wet);
      wet.connect(out);

      const voices: Array<{ freq: number; freqEnd: number; type: OscillatorType; detune: number; level: number }> = [
        { freq: midiToHz(45), freqEnd: midiToHz(52), type: "sine", detune: -4, level: 0.5 },
        { freq: midiToHz(45), freqEnd: midiToHz(52), type: "triangle", detune: 9, level: 0.3 },
        { freq: midiToHz(40), freqEnd: midiToHz(47), type: "sine", detune: -6, level: 0.26 },
      ];
      let padOsc: OscillatorNode | null = null;
      for (const voice of voices) {
        const osc = ctx.createOscillator();
        osc.type = voice.type;
        osc.frequency.setValueAtTime(snapToDorian(voice.freq), t0);
        osc.frequency.exponentialRampToValueAtTime(snapToDorian(voice.freqEnd), glideEnd);
        osc.detune.value = voice.detune;
        const gain = ctx.createGain();
        gain.gain.value = voice.level;
        osc.connect(gain);
        gain.connect(filter);
        osc.start(t0);
        osc.stop(endAt + 0.05);
        padOsc = osc;
      }
      if (padOsc !== null) {
        padOsc.onended = () => {
          delay.disconnect();
          feedback.disconnect();
          wet.disconnect();
        };
      }

      /* Airy top: looped noise highpassed, swelling with the pad and
         releasing a little sooner than the oscillators. */
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = "highpass";
      airFilter.frequency.value = 3400;
      airFilter.Q.value = 0.7;
      const airEnv = ctx.createGain();
      airEnv.gain.setValueAtTime(0, t0);
      airEnv.gain.linearRampToValueAtTime(0.045, t0 + attackS * 1.3);
      airEnv.gain.setValueAtTime(0.045, releaseAt - 0.15);
      airEnv.gain.exponentialRampToValueAtTime(0.0001, releaseAt + 1.25);
      airFilter.connect(airEnv);
      airEnv.connect(out);
      const air = ctx.createBufferSource();
      air.buffer = noiseBuffer(ctx);
      air.loop = true;
      air.connect(airFilter);
      air.start(t0, Math.random() * 1.5);
      air.stop(releaseAt + 1.35);
      break;
    }
    case "thread.open":
      noise({ type: "highpass", freq: 1200, q: 0.7, attackMs: 60, decayMs: around(380, 60), pan: panJitter(0.06) });
      noise({
        type: "bandpass",
        freq: pct(2100, 15),
        freqEnd: pct(2400, 15),
        q: 2,
        glideMs: 200,
        attackMs: 80,
        decayMs: 300,
        gainDb: -6,
      });
      break;
    case "thread.knot": {
      const spacing = around(140, 30);
      noise({ type: "bandpass", freq: pct(800, 12), q: 1.5, attackMs: 10, decayMs: 90 });
      noise({ type: "bandpass", freq: pct(1100, 12), q: 1.5, attackMs: 10, decayMs: 90, at: spacing, gainDb: -2 });
      noise({ type: "lowpass", freq: 250, q: 0.8, attackMs: 6, decayMs: 120, at: spacing, gainDb: -3 });
      tone({ freq: KNOT_BODY_HZ.root, attackMs: 6, decayMs: 420, gainDb: -11 });
      tone({ freq: KNOT_BODY_HZ.fifth, attackMs: 6, decayMs: 380, gainDb: -14 });
      break;
    }
    case "thread.autoknot": {
      const spacing = around(140, 25);
      noise({ type: "bandpass", freq: 500, freqEnd: pct(1500, 10), q: 1.3, glideMs: 300, attackMs: 12, decayMs: 300 });
      noise({ type: "bandpass", freq: pct(800, 12), q: 1.5, attackMs: 10, decayMs: 90, at: 300 });
      noise({ type: "bandpass", freq: pct(1100, 12), q: 1.5, attackMs: 10, decayMs: 90, at: 300 + spacing, gainDb: -2 });
      noise({ type: "lowpass", freq: 200, q: 0.8, attackMs: 6, decayMs: 140, at: 300 + spacing, gainDb: -3 });
      tone({ freq: KNOT_BODY_HZ.root, attackMs: 6, decayMs: 420, gainDb: -11 });
      tone({ freq: AUTOKNOT_PLUCK_HZ, attackMs: 4, decayMs: 520, at: 460, gainDb: -13 });
      break;
    }
    case "day.seal":
      /* The signature: dry wooden thump, a late fibre tear, room bloom off the send. */
      noise({ type: "lowpass", freq: 1800, q: 0.9, attackMs: 2, decayMs: pct(140, 10) });
      tone({ freq: 180, freqEnd: around(70, 8), glideMs: 160, attackMs: 2, decayMs: 160, gainDb: -2 });
      noise({ type: "bandpass", freq: pct(900, 10), q: 3, attackMs: 3, decayMs: pct(220, 10), at: 30, gainDb: -6 });
      noise({ type: "bandpass", freq: pct(1500, 15), q: 2, attackMs: 4, decayMs: 180, at: 150, gainDb: -11 });
      break;
    case "knot.hover": {
      const thread = opts.thread ?? 1;
      noise({ type: "bandpass", freq: pct(2600, 20), q: 1.8, attackMs: 15, decayMs: pct(70, 20), gainDb: -4, pan: panJitter(0.1) });
      tone({ freq: THREAD_PITCHES[thread].hz, attackMs: 4, decayMs: 420, gainDb: -16 });
      break;
    }

    /* Moving around the table. */
    case "nav.tab":
      noise({ type: "bandpass", freq: pct(1500, 15), q: 1, attackMs: 10, decayMs: pct(110, 20), pan: panJitter(0.08) });
      noise({ type: "lowpass", freq: 300, q: 0.8, attackMs: 6, decayMs: 60, at: 90, gainDb: -5 });
      break;
    case "sheet.open":
      noise({ type: "bandpass", freq: pct(650, 10), q: 1.2, attackMs: 40, decayMs: around(260, 40) });
      noise({ type: "lowpass", freq: 220, q: 0.9, attackMs: 8, decayMs: 60, at: 220, gainDb: -4 });
      break;
    case "sheet.close":
      noise({ type: "bandpass", freq: 900, freqEnd: pct(400, 10), q: 1.2, glideMs: 180, attackMs: 8, decayMs: 180, pan: panJitter(0.05) });
      noise({ type: "lowpass", freq: 200, q: 0.9, attackMs: 6, decayMs: 90, at: 140, gainDb: -4 });
      break;
    /* Wave 2 surfaces (W2): the sheet foley, lighter — a menu flicks, a
       popover lifts, a toggle clicks the desk switch down a notch. */
    case "menu.open":
      noise({ type: "bandpass", freq: pct(900, 12), freqEnd: pct(1700, 12), q: 1.5, glideMs: 90, attackMs: 6, decayMs: 120 });
      noise({ type: "highpass", freq: pct(2600, 10), q: 1, attackMs: 2, decayMs: 40, at: 60, gainDb: -7 });
      break;
    case "menu.close":
      noise({ type: "bandpass", freq: pct(1500, 12), freqEnd: pct(700, 12), q: 1.4, glideMs: 110, attackMs: 6, decayMs: 130 });
      noise({ type: "lowpass", freq: 220, q: 0.9, attackMs: 5, decayMs: 80, at: 90, gainDb: -5 });
      break;
    case "popover.open":
      noise({ type: "bandpass", freq: pct(700, 10), freqEnd: pct(1200, 10), q: 1.2, glideMs: 140, attackMs: 25, decayMs: 190 });
      noise({ type: "highpass", freq: pct(2400, 12), q: 0.9, attackMs: 3, decayMs: 50, at: 90, gainDb: -8 });
      break;
    case "popover.close":
      noise({ type: "bandpass", freq: pct(1100, 10), freqEnd: pct(550, 10), q: 1.2, glideMs: 140, attackMs: 8, decayMs: 170 });
      noise({ type: "lowpass", freq: 200, q: 0.9, attackMs: 5, decayMs: 80, at: 110, gainDb: -5 });
      break;
    case "toggle.on":
      tone({ freq: snapToDorian(around(760, 30)), attackMs: 1, decayMs: 28, gainDb: -5 });
      noise({ type: "highpass", freq: pct(2700, 10), q: 1, attackMs: 1, decayMs: 32, gainDb: -4 });
      break;
    case "toggle.off":
      tone({ freq: snapToDorian(around(640, 25)), freqEnd: snapToDorian(around(480, 20)), glideMs: 60, attackMs: 1, decayMs: 55, gainDb: -4 });
      noise({ type: "highpass", freq: pct(2300, 10), q: 1, attackMs: 1, decayMs: 36, gainDb: -5 });
      break;
    case "keep.on":
      noise({ type: "bandpass", freq: pct(2800, 15), q: 2.4, attackMs: 2, decayMs: 45 });
      tone({ freq: snapToDorian(around(660, 30)), attackMs: 2, decayMs: 60, gainDb: -6 });
      break;
    case "keep.off":
      tone({ freq: snapToDorian(around(660, 30)), freqEnd: snapToDorian(around(520, 25)), glideMs: 70, attackMs: 2, decayMs: 70, gainDb: -3 });
      noise({ type: "bandpass", freq: pct(2400, 15), q: 2, attackMs: 3, decayMs: 60, gainDb: -5 });
      break;
    case "follow.on":
      noise({ type: "bandpass", freq: 700, freqEnd: pct(1300, 12), q: 1.4, glideMs: 160, attackMs: 10, decayMs: 200, pan: panJitter(0.08) });
      noise({ type: "highpass", freq: 2500, q: 0.8, attackMs: 2, decayMs: 30, at: 150, gainDb: -8 });
      break;
    case "follow.off":
      noise({ type: "bandpass", freq: 1300, freqEnd: pct(650, 12), q: 1.3, glideMs: 180, attackMs: 10, decayMs: 220, pan: panJitter(0.08) });
      break;
    case "invite.send":
      noise({ type: "bandpass", freq: pct(1200, 15), q: 1.1, attackMs: 20, decayMs: 200 });
      noise({ type: "lowpass", freq: 700, q: 1, attackMs: 6, decayMs: 90, at: around(180, 30), gainDb: -4 });
      break;
    case "share":
      noise({ type: "highpass", freq: 900, q: 0.8, attackMs: 30, decayMs: around(300, 50), pan: 0.12 + panJitter(0.05) });
      noise({ type: "bandpass", freq: pct(1800, 15), freqEnd: pct(1500, 15), q: 1.6, glideMs: 180, attackMs: 40, decayMs: 250, gainDb: -6 });
      break;

    /* People arriving. */
    case "notify.stitched":
      tone({ freq: 440, freqEnd: snapToDorian(415), glideMs: 120, attackMs: 4, decayMs: 120, gainDb: -6 });
      noise({ type: "bandpass", freq: pct(1600, 12), q: 1.8, attackMs: 4, decayMs: 130, gainDb: -4 });
      break;
    case "notify.invited":
      tone({ freq: snapToDorian(around(320, 20)), attackMs: 3, decayMs: 70, gainDb: -4 });
      noise({ type: "bandpass", freq: pct(2400, 15), q: 2, attackMs: 3, decayMs: 50, gainDb: -5 });
      break;
    case "notify.knotted": {
      const spacing = around(160, 30);
      noise({ type: "bandpass", freq: pct(750, 10), q: 1.2, attackMs: 8, decayMs: 120 });
      noise({ type: "bandpass", freq: pct(1000, 10), q: 1.2, attackMs: 8, decayMs: 120, at: spacing, gainDb: -2 });
      noise({ type: "lowpass", freq: 220, q: 0.8, attackMs: 6, decayMs: 100, at: spacing, gainDb: -5 });
      break;
    }
    /* Word garden (wave 6, ./garden): grown, not typed. Given
       opts.garden { species, seed } the pitch and timbre are
       deterministic for that plant (sproutParams/bloomParams); without
       them a fresh seed is drawn per play, like every other event. */
    case "garden.sprout": {
      const species = opts.garden?.species ?? "herb";
      const seed = opts.garden?.seed ?? (Math.floor(Math.random() * 4294967296) >>> 0);
      const p = sproutParams(species, seed);
      noise({ type: "bandpass", freq: p.tickHz, q: p.tickQ, attackMs: 2, decayMs: p.tickDecayMs, pan: p.pan });
      if (p.hz !== null && p.bodyHz !== null) {
        tone({ freq: p.hz, type: "triangle", attackMs: 3, decayMs: p.decayMs, gainDb: p.pluckGainDb, pan: p.pan * 0.6 });
        tone({ freq: p.bodyHz, attackMs: 4, decayMs: Math.round(p.decayMs * 0.55), gainDb: p.bodyGainDb, pan: p.pan * 0.6 });
      }
      break;
    }
    case "garden.rustle": {
      const rng =
        opts.garden?.seed !== undefined
          ? createSeededRng(((opts.garden.seed >>> 0) ^ 0x52555354) >>> 0)
          : Math.random;
      /* The merged burst: one soft leaf-shift swell carrying the ticks
         that arrived too fast to sound one by one. */
      noise({
        type: "bandpass",
        freq: 900 + rng() * 250,
        freqEnd: 1500 + rng() * 400,
        q: 1.1,
        glideMs: 260,
        attackMs: 65,
        decayMs: 340,
        gainDb: -5,
        pan: (rng() * 2 - 1) * 0.1,
      });
      const ticks = 3 + Math.floor(rng() * 3);
      for (let i = 0; i < ticks; i += 1) {
        noise({
          type: "bandpass",
          freq: 2300 + rng() * 900,
          q: 2,
          attackMs: 2,
          decayMs: 40 + rng() * 25,
          at: 25 + i * (35 + rng() * 45),
          gainDb: -8 - i * 1.5,
        });
      }
      break;
    }
    case "garden.bloom": {
      const seed = opts.garden?.seed ?? (Math.floor(Math.random() * 4294967296) >>> 0);
      const p = bloomParams(seed);
      /* Airy swell with a soft chime heart: fundamental, octave ghost,
         late fifth, and breath over the top. Rare, so it gets the room. */
      tone({ freq: p.hz, type: "sine", attackMs: p.attackMs, decayMs: p.decayMs, gainDb: -7, pan: p.pan });
      tone({ freq: p.hz * 2, type: "sine", attackMs: p.attackMs + 60, decayMs: Math.round(p.decayMs * 0.7), gainDb: -19, pan: p.pan });
      tone({ freq: p.fifthHz, type: "sine", attackMs: p.attackMs + 140, decayMs: Math.round(p.decayMs * 0.85), gainDb: -15, pan: p.pan * 0.5 });
      noise({
        type: "bandpass",
        freq: 2300,
        freqEnd: 2900,
        q: 0.9,
        glideMs: p.attackMs + 300,
        attackMs: p.attackMs,
        decayMs: Math.round(p.decayMs * 0.8),
        gainDb: -17,
        pan: p.pan,
      });
      break;
    }
    case "garden.seeds": {
      const rng =
        opts.garden?.seed !== undefined
          ? createSeededRng(((opts.garden.seed >>> 0) ^ 0x53454544) >>> 0)
          : Math.random;
      /* The pause puff: held breath letting go, two seed motes in it. */
      noise({
        type: "bandpass",
        freq: 1250 + rng() * 250,
        freqEnd: 2100 + rng() * 500,
        q: 1.1,
        glideMs: 520,
        attackMs: 150,
        decayMs: 500,
        gainDb: -6,
        pan: (rng() * 2 - 1) * 0.14,
      });
      noise({ type: "highpass", freq: 3400, q: 0.9, attackMs: 3, decayMs: 36, at: 90 + rng() * 60, gainDb: -20 });
      noise({ type: "highpass", freq: 3600, q: 0.9, attackMs: 3, decayMs: 32, at: 240 + rng() * 80, gainDb: -23 });
      break;
    }
    /* Garden typing (garden-sound3): organic taps replacing the page
       nib on /garden only. Softer attacks and lower band centres than
       type.* (nothing clicky or harsh), every voice randomized per
       play, token gains a few dB under the page typing so a long
       session never fatigues. Letters draw from a small family
       (twig tick, pebble click, leaf brush) so no two taps alike. */
    case "garden.type.letter": {
      const draw = Math.random();
      if (draw < 0.5) {
        /* Twig tick: woody band with a soft body under it. */
        noise({ type: "bandpass", freq: pct(1500, 22), q: 1.2, attackMs: 4, decayMs: pct(46, 25), pan: panJitter(0.1) });
        tone({ freq: around(190, 25), freqEnd: around(115, 15), glideMs: 35, attackMs: 3, decayMs: 32, gainDb: -8 });
      } else if (draw < 0.8) {
        /* Pebble click: brighter, shorter, a breath quieter. */
        noise({ type: "bandpass", freq: pct(2200, 18), q: 2.4, attackMs: 3, decayMs: pct(28, 20), gainDb: -3, pan: panJitter(0.12) });
        tone({ freq: around(660, 60), attackMs: 2, decayMs: 18, gainDb: -13 });
      } else {
        /* Leaf brush: the softest letter, air over grass. */
        noise({
          type: "bandpass",
          freq: pct(800, 15),
          freqEnd: pct(1450, 15),
          q: 0.9,
          glideMs: 45,
          attackMs: 7,
          decayMs: pct(64, 20),
          gainDb: -2,
          pan: panJitter(0.14),
        });
      }
      break;
    }
    case "garden.type.space":
      /* A soft breath of grass: slow band swell, no tick at all. */
      noise({
        type: "bandpass",
        freq: pct(520, 12),
        freqEnd: pct(920, 12),
        q: 0.8,
        glideMs: 130,
        attackMs: 26,
        decayMs: pct(165, 15),
        pan: panJitter(0.06),
      });
      tone({ freq: around(125, 12), freqEnd: around(82, 8), glideMs: 110, attackMs: 8, decayMs: 100, gainDb: -11 });
      break;
    case "garden.type.punct":
      /* Pebble on stone: one bright dry click, quiet. */
      noise({ type: "bandpass", freq: pct(2400, 16), q: 2.1, attackMs: 3, decayMs: pct(30, 20), pan: panJitter(0.12) });
      tone({ freq: around(520, 45), attackMs: 2, decayMs: pct(24, 20), gainDb: -10 });
      break;
    case "garden.type.newline":
      /* A deeper wood knock: low body first, woody edge after. */
      tone({ freq: around(145, 14), freqEnd: around(68, 8), glideMs: 95, attackMs: 4, decayMs: pct(135, 15), gainDb: -5 });
      noise({ type: "lowpass", freq: pct(680, 12), q: 0.9, attackMs: 3, decayMs: pct(85, 15), gainDb: -2 });
      noise({ type: "bandpass", freq: pct(950, 15), q: 1.4, attackMs: 3, decayMs: 55, at: around(42, 12), gainDb: -8 });
      break;
    case "garden.type.erase":
      /* A dry leaf turned over: falling band, faint crinkle after. */
      noise({
        type: "bandpass",
        freq: pct(1650, 15),
        freqEnd: pct(920, 15),
        q: 0.9,
        glideMs: 85,
        attackMs: 10,
        decayMs: pct(115, 18),
        pan: panJitter(0.07),
      });
      noise({ type: "highpass", freq: pct(3400, 12), q: 0.8, attackMs: 3, decayMs: 38, at: around(34, 14), gainDb: -13 });
      break;
    case "seed.reveal":
      noise({ type: "highpass", freq: 1500, q: 0.9, attackMs: 3, decayMs: 60 });
      noise({ type: "bandpass", freq: 1000, freqEnd: pct(2200, 10), q: 1.7, glideMs: 180, attackMs: 15, decayMs: 160, at: 40, gainDb: -5 });
      break;
    case "spool.empty": {
      const second = around(110, 25);
      const third = around(260, 25);
      [0, -3, -6].forEach((gainDb, i) => {
        const at = i === 0 ? 0 : i === 1 ? second : third;
        tone({ freq: around(240, 15), attackMs: 2, decayMs: 45, at, gainDb });
        noise({ type: "bandpass", freq: pct(2000, 15), q: 2.2, attackMs: 2, decayMs: 35, at, gainDb: gainDb - 4 });
      });
      break;
    }
    case "error":
      noise({ type: "bandpass", freq: pct(500, 12), q: 2.8, attackMs: 6, decayMs: 80, holdMs: around(90, 30) });
      tone({ freq: snapToDorian(300), freqEnd: snapToDorian(240), glideMs: 170, attackMs: 5, decayMs: 170, gainDb: -6 });
      break;
    case "signin": {
      const spacing = around(120, 20);
      noise({ type: "bandpass", freq: pct(1800, 12), q: 1.6, attackMs: 3, decayMs: 40 });
      noise({ type: "bandpass", freq: pct(1800, 12), q: 1.6, attackMs: 3, decayMs: 40, at: spacing, gainDb: -2 });
      noise({ type: "lowpass", freq: 350, q: 0.9, attackMs: 6, decayMs: 160, at: spacing, gainDb: -4 });
      break;
    }
    case "sound.on":
      tone({ freq: 900, attackMs: 1, decayMs: 25, gainDb: -4 });
      noise({ type: "highpass", freq: pct(2800, 10), q: 1, attackMs: 1, decayMs: pct(35, 20), gainDb: -3 });
      break;
    case "sound.off":
      /* The same desk switch thrown the other way, quieter, then silence. */
      tone({ freq: snapToDorian(700), attackMs: 1, decayMs: 30, gainDb: -4 });
      noise({ type: "highpass", freq: pct(2400, 10), q: 1, attackMs: 1, decayMs: 40, gainDb: -3 });
      break;
    /* The hand pad: dipped, pooling, lifted. The drawing itself is the brush voice. */
    case "hand.dip":
      tone({ freq: pct(900, 8), freqEnd: pct(600, 10), glideMs: 90, attackMs: 5, decayMs: 110, gainDb: -6 });
      noise({ type: "lowpass", freq: pct(900, 15), q: 0.8, attackMs: 4, decayMs: 90, gainDb: -10 });
      break;
    case "hand.pool":
      noise({ type: "lowpass", freq: pct(500, 12), q: 0.9, attackMs: 320, decayMs: 480, gainDb: -4 });
      noise({ type: "bandpass", freq: pct(300, 15), q: 1.2, attackMs: 340, decayMs: 460, gainDb: -9 });
      break;
    case "hand.lift":
      noise({ type: "bandpass", freq: pct(2200, 12), freqEnd: pct(700, 15), q: 1.3, glideMs: 80, attackMs: 3, decayMs: 80 });
      noise({ type: "highpass", freq: pct(3000, 10), q: 0.9, attackMs: 2, decayMs: 35, gainDb: -8 });
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* The brush voice: a wet brush dragged over dry paper, continuously. */
/* ------------------------------------------------------------------ */

/** Handle for a running continuous voice. update() after stop() is a no-op. */
export interface BrushVoiceHandle {
  update(params: BrushVoiceParams, atTime?: number): void;
  stop(atTime?: number): void;
}

/*
  Pre-rendered loop for the brush: pink-ish noise (a few one-pole layers)
  with a breath of raw white for grain, peak-normalised, ends crossfaded
  so the loop never clicks. Made once per context, like the noise buffer.
*/
const brushBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function brushBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = brushBuffers.get(ctx);
  if (cached) {
    return cached;
  }
  const length = Math.floor(ctx.sampleRate * BRUSH_VOICE.bufferDurationS);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let peak = 0;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.296516;
    b2 = 0.57 * b2 + white * 0.35225;
    b3 = -0.99 * b3 + white * 1.976;
    const pink = (b0 + b1 + b2 + b3) * 0.11;
    const sample = pink * 0.85 + white * 0.18;
    data[i] = sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const scale = peak > 0 ? 0.85 / peak : 1;
  for (let i = 0; i < length; i += 1) {
    data[i] *= scale;
  }
  /* Crossfade the tail into the head so the loop wraps without a click. */
  const fade = Math.min(2048, Math.floor(length / 8));
  for (let i = 0; i < fade; i += 1) {
    const t = i / fade;
    const head = data[i];
    const tail = data[length - fade + i];
    data[i] = head * t + tail * (1 - t);
    data[length - fade + i] = tail * t + head * (1 - t);
  }
  brushBuffers.set(ctx, buffer);
  return buffer;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

interface BrushTargets {
  mainGain: number;
  bandHz: number;
  wetHz: number;
  dragGain: number;
  dragHz: number;
  tickRate: number;
  tickLevel: number;
}

/** Map drawing state to voice targets. Still means silent, however wet the brush. */
function brushTargets(params: BrushVoiceParams): BrushTargets {
  const speed = Math.max(0, Number.isFinite(params.speed) ? (params.speed as number) : 0);
  const pressure = clamp01(Number.isFinite(params.pressure) ? (params.pressure as number) : 0.6);
  const load = clamp01(Number.isFinite(params.load) ? (params.load as number) : 1);
  const speedT = clamp01(speed / BRUSH_VOICE.speedRef);
  const curve = Math.pow(speedT, 0.55);
  const rawActivity = clamp01(speed / BRUSH_VOICE.activityRef);
  const activity = rawActivity * rawActivity * (3 - 2 * rawActivity);
  return {
    mainGain: dbToLin(lerp(BRUSH_VOICE.gainMinDb, BRUSH_VOICE.gainCeilingDb, curve)) * activity,
    bandHz: lerp(BRUSH_VOICE.bandMinHz, BRUSH_VOICE.bandMaxHz, curve),
    wetHz: lerp(BRUSH_VOICE.wetLowMinHz, BRUSH_VOICE.wetLowMaxHz, curve),
    dragGain:
      dbToLin(BRUSH_VOICE.dragMaxDb) * activity * (0.35 + 0.65 * pressure) * (1 - 0.65 * curve),
    dragHz: lerp(BRUSH_VOICE.dragMaxHz, BRUSH_VOICE.dragMinHz, curve),
    tickRate:
      BRUSH_VOICE.tickMaxPerSec * Math.pow(speedT, 0.7) * (0.25 + 0.75 * (1 - load)) * activity,
    tickLevel: 0.4 + 0.6 * activity,
  };
}

/**
 * Start the wet-brush voice into dest (the UI bus), dry and centred.
 * update() follows speed/pressure/load with ~40 ms smoothing; stop()
 * fades fast and releases every node. atTime is the audio clock, used by
 * the offline render to lay a scripted curve ahead of time.
 */
export function startBrushVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  startAt?: number,
): BrushVoiceHandle {
  const t0 = startAt ?? ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(1, t0);
  out.connect(dest);

  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.setValueAtTime(BRUSH_VOICE.bandMinHz, t0);
  band.Q.setValueAtTime(BRUSH_VOICE.bandQ, t0);
  const wet = ctx.createBiquadFilter();
  wet.type = "lowpass";
  wet.frequency.setValueAtTime(BRUSH_VOICE.wetLowMinHz, t0);
  wet.Q.setValueAtTime(0.7, t0);
  const mainGain = ctx.createGain();
  mainGain.gain.setValueAtTime(0, t0);
  band.connect(wet);
  wet.connect(mainGain);
  mainGain.connect(out);

  const source = ctx.createBufferSource();
  source.buffer = brushBuffer(ctx);
  source.loop = true;
  source.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.02;
  source.connect(band);
  source.start(t0, Math.random() * 1.5);

  const dragFilter = ctx.createBiquadFilter();
  dragFilter.type = "bandpass";
  dragFilter.frequency.setValueAtTime(BRUSH_VOICE.dragMaxHz, t0);
  dragFilter.Q.setValueAtTime(BRUSH_VOICE.dragQ, t0);
  const dragGain = ctx.createGain();
  dragGain.gain.setValueAtTime(0, t0);
  dragFilter.connect(dragGain);
  dragGain.connect(out);

  const dragSource = ctx.createBufferSource();
  dragSource.buffer = brushBuffer(ctx);
  dragSource.loop = true;
  dragSource.playbackRate.value = 0.94 + (Math.random() * 2 - 1) * 0.02;
  dragSource.connect(dragFilter);
  dragSource.start(t0, 0.7 + Math.random());

  let stopped = false;
  let nextTickAt = t0 + 0.06;
  let targets: BrushTargets = brushTargets({ speed: 0 });

  const disconnectAll = (): void => {
    for (const node of [source, band, wet, mainGain, dragSource, dragFilter, dragGain, out] as AudioNode[]) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
  };
  source.onended = disconnectAll;

  const tick = (at: number): void => {
    const src = ctx.createBufferSource();
    src.buffer = brushBuffer(ctx);
    src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(
      lerp(BRUSH_VOICE.tickHighpassMinHz, BRUSH_VOICE.tickHighpassMaxHz, Math.random()),
      at,
    );
    hp.Q.setValueAtTime(0.8, at);
    const env = ctx.createGain();
    const peakDb = lerp(BRUSH_VOICE.tickMinDb, BRUSH_VOICE.tickMaxDb, Math.random());
    const peak = dbToLin(peakDb) * targets.tickLevel;
    const durS = 0.003 + Math.random() * 0.003;
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + 0.001);
    env.gain.exponentialRampToValueAtTime(0.0001, at + durS);
    src.connect(hp);
    hp.connect(env);
    env.connect(out);
    src.start(at, Math.random() * 1.8);
    src.stop(at + durS + 0.02);
  };

  const update = (params: BrushVoiceParams, atTime?: number): void => {
    if (stopped) {
      return;
    }
    const t = atTime ?? ctx.currentTime;
    targets = brushTargets(params);
    mainGain.gain.setTargetAtTime(targets.mainGain, t, BRUSH_VOICE.gainSmoothingS);
    dragGain.gain.setTargetAtTime(targets.dragGain, t, BRUSH_VOICE.gainSmoothingS);
    band.frequency.setTargetAtTime(targets.bandHz, t, BRUSH_VOICE.filterSmoothingS);
    wet.frequency.setTargetAtTime(targets.wetHz, t, BRUSH_VOICE.filterSmoothingS);
    dragFilter.frequency.setTargetAtTime(targets.dragHz, t, BRUSH_VOICE.filterSmoothingS);
    /* Bristle ticks: a randomized sparse stream, scheduled a little ahead. */
    const horizon = t + BRUSH_VOICE.tickLookaheadS;
    let guard = 0;
    while (nextTickAt < horizon && guard < 12) {
      guard += 1;
      if (targets.tickRate < 0.05) {
        nextTickAt = horizon;
        break;
      }
      const at = Math.max(nextTickAt, t);
      tick(at);
      const gap = Math.min(1.2, Math.max(0.025, -Math.log(1 - Math.random()) / targets.tickRate));
      nextTickAt = at + gap;
    }
  };

  const stop = (atTime?: number): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    const t = atTime ?? ctx.currentTime;
    out.gain.setTargetAtTime(0, t, 0.035);
    try {
      source.stop(t + 0.25);
    } catch {
      // already stopped
    }
    try {
      dragSource.stop(t + 0.25);
    } catch {
      // already stopped
    }
  };

  return { update, stop };
}

/* ------------------------------------------------------------------ */
/* The breeze bed (garden): filtered pink noise breathing under the    */
/* writing, almost inaudible at rest. Two click-free looped layers     */
/* (the brush buffer, crossfaded at its loop point) through a lowpass  */
/* body and a bandpass leaf hiss, both wandering on slow LFOs. A gust  */
/* swells gain and opens the filter over ~1 s, holds a breath, and     */
/* settles back over ~3 s. fadeOut/stop release every node; nothing    */
/* loops audibly because the sources stop, they are not just muted.    */
/* ------------------------------------------------------------------ */

const WIND_REST = 0.016; /* body gain at rest (linear, re the UI bus) */
const WIND_HISS_REST = 0.0064; /* leaf hiss at rest: 0.4 x body */
const WIND_FILTER_HZ = 420;
const WIND_FADE_IN_S = 2.2;
const WIND_SEND_DB = -28;

export function startGardenWind(
  ctx: BaseAudioContext,
  dest: AudioNode,
  room: AudioNode | null,
  startAt?: number,
): GardenWindHandle {
  const t0 = startAt ?? ctx.currentTime;
  const clamp01Wind = (v: number): number =>
    Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

  const master = ctx.createGain();
  master.gain.setValueAtTime(0, t0);
  master.gain.linearRampToValueAtTime(1, t0 + WIND_FADE_IN_S);
  master.connect(dest);
  if (room) {
    const send = ctx.createGain();
    send.gain.value = dbToLin(WIND_SEND_DB);
    master.connect(send);
    send.connect(room);
  }

  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(WIND_REST, t0);
  bodyGain.connect(master);
  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = "lowpass";
  bodyFilter.frequency.setValueAtTime(WIND_FILTER_HZ, t0);
  bodyFilter.Q.setValueAtTime(0.7, t0);
  bodyFilter.connect(bodyGain);
  const bodySource = ctx.createBufferSource();
  bodySource.buffer = brushBuffer(ctx);
  bodySource.loop = true;
  bodySource.playbackRate.value = 0.85;
  bodySource.connect(bodyFilter);
  bodySource.start(t0, Math.random() * 1.5);

  const hissFilter = ctx.createBiquadFilter();
  hissFilter.type = "bandpass";
  hissFilter.frequency.setValueAtTime(850, t0);
  hissFilter.Q.setValueAtTime(0.6, t0);
  const hissGain = ctx.createGain();
  hissGain.gain.setValueAtTime(WIND_HISS_REST, t0);
  hissFilter.connect(hissGain);
  hissGain.connect(master);
  const hissSource = ctx.createBufferSource();
  hissSource.buffer = brushBuffer(ctx);
  hissSource.loop = true;
  hissSource.playbackRate.value = 0.62;
  hissSource.connect(hissFilter);
  hissSource.start(t0, 0.9 + Math.random());

  /* Slow wander: gain breathes ±35% at 0.07 Hz, the filter drifts
     ±90 Hz at 0.05 Hz, so the bed never settles into a loop you can hear. */
  const gainLfo = ctx.createOscillator();
  gainLfo.type = "sine";
  gainLfo.frequency.setValueAtTime(0.07, t0);
  const gainLfoDepth = ctx.createGain();
  gainLfoDepth.gain.setValueAtTime(WIND_REST * 0.35, t0);
  gainLfo.connect(gainLfoDepth);
  gainLfoDepth.connect(bodyGain.gain);
  gainLfo.start(t0);

  const filterLfo = ctx.createOscillator();
  filterLfo.type = "sine";
  filterLfo.frequency.setValueAtTime(0.05, t0);
  const filterLfoDepth = ctx.createGain();
  filterLfoDepth.gain.setValueAtTime(90, t0);
  filterLfo.connect(filterLfoDepth);
  filterLfoDepth.connect(bodyFilter.frequency);
  filterLfo.start(t0);

  let stopped = false;
  let trackedBody = WIND_REST;
  let trackedHiss = WIND_HISS_REST;

  const masterLevelAt = (t: number): number => {
    if (t <= t0) {
      return 0;
    }
    return clamp01Wind((t - t0) / WIND_FADE_IN_S);
  };

  const disconnectAll = (): void => {
    for (const node of [
      bodySource, bodyFilter, bodyGain, hissSource, hissFilter, hissGain,
      gainLfo, gainLfoDepth, filterLfo, filterLfoDepth, master,
    ] as AudioNode[]) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
  };
  bodySource.onended = disconnectAll;

  const release = (at: number, fadeS: number): void => {
    const cur = masterLevelAt(at);
    master.gain.cancelScheduledValues(at);
    master.gain.setValueAtTime(cur, at);
    master.gain.linearRampToValueAtTime(0, at + fadeS);
    const stopAt = at + fadeS + 0.15;
    for (const src of [bodySource, hissSource, gainLfo, filterLfo]) {
      try {
        src.stop(stopAt);
      } catch {
        // already stopped
      }
    }
  };

  const handle: GardenWindHandle = {
    get stopped(): boolean {
      return stopped;
    },
    gust(strength: number, atTime?: number): void {
      if (stopped) {
        return;
      }
      const s = clamp01Wind(strength);
      const t = atTime ?? ctx.currentTime;
      const bodyPeak = WIND_REST * (1 + s * 3.4);
      const hissPeak = WIND_HISS_REST * (1 + s * 3);
      const freqPeak = WIND_FILTER_HZ + s * 240;
      const swell = (param: AudioParam, cur: number, peak: number): void => {
        param.cancelScheduledValues(t);
        param.setValueAtTime(cur, t);
        param.linearRampToValueAtTime(peak, t + 1.15);
        param.setValueAtTime(peak, t + 1.75);
        param.linearRampToValueAtTime(
          param === bodyGain.gain ? WIND_REST : param === hissGain.gain ? WIND_HISS_REST : WIND_FILTER_HZ,
          t + 4.65,
        );
      };
      swell(bodyGain.gain, trackedBody, bodyPeak);
      swell(hissGain.gain, trackedHiss, hissPeak);
      swell(bodyFilter.frequency, WIND_FILTER_HZ, freqPeak);
      trackedBody = WIND_REST;
      trackedHiss = WIND_HISS_REST;
    },
    fadeOut(atTime?: number): void {
      if (stopped) {
        return;
      }
      stopped = true;
      release(atTime ?? ctx.currentTime, 1.6);
    },
    stop(atTime?: number): void {
      if (stopped) {
        return;
      }
      stopped = true;
      release(atTime ?? ctx.currentTime, 0.28);
    },
  };
  return handle;
}

/* ------------------------------------------------------------------ */
/* The garden ambience (garden-sound3): the breeze bed plus gentle     */
/* water, a low breathing drone, sparse kalimba notes that answer      */
/* growth and blooms, and distant birds, sparingly. It replaces the    */
/* page's Dorian Room music on /garden only (the engine rests the page */
/* music there); nowhere else changes. Ambient events (birds,          */
/* droplets, unattended kalimba notes) are planned on seeded Poisson-  */
/* ish gaps and scheduled on the audio clock: a lookahead timer drives */
/* scheduleUntil live, offline renders call it once for the span, so   */
/* nothing loops audibly and a 60 s render never becomes a pattern.    */
/* Growth answers arrive through sprout/grow/bloom with their own      */
/* minimum gaps and a cap on sounding note voices.                     */
/* ------------------------------------------------------------------ */

const AMBIENCE_FADE_IN_S = 2.8;
const AMBIENCE_SEND_DB = -26;
const WATER_REST = 0.0045; /* trickle gain re the ambience bus */
const DRONE_REST = 0.0065; /* D drone gain re the ambience bus */
const KALIMBA_PEAK = 0.03; /* sprout answer peak */
const BIRD_PEAK = 0.0085; /* distant syllable peak */
const DROPLET_PEAK = 0.011;
const AMBIENCE_DUCK_GAIN = 0.42; /* while typing fast, about -7.5 dB */
const EVENT_NOTE_MIN_GAP_S = 1.0; /* sprout/grow answers share this clock */
const BLOOM_NOTE_MIN_GAP_S = 2.5;
const MAX_NOTE_VOICES = 3;
const AMBIENCE_LOOKAHEAD_S = 1.5;
const AMBIENCE_TICK_MS = 400;

export function startGardenAmbience(
  ctx: BaseAudioContext,
  dest: AudioNode,
  room: AudioNode | null,
  startAt?: number,
  seed?: number,
): GardenAmbienceHandle {
  const t0 = startAt ?? ctx.currentTime;
  const live = startAt === undefined;
  const rng = createSeededRng(seed ?? (Math.floor(Math.random() * 4294967296) >>> 0));
  const fx = (): number => rng();
  const clamp01Amb = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

  /* Chain: layers -> ambBus -> duckGain -> master -> dest (+room tap). */
  const ambBus = ctx.createGain();
  ambBus.gain.setValueAtTime(1, t0);
  const duckGain = ctx.createGain();
  duckGain.gain.setValueAtTime(1, t0);
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, t0);
  master.gain.linearRampToValueAtTime(1, t0 + AMBIENCE_FADE_IN_S);
  ambBus.connect(duckGain);
  duckGain.connect(master);
  master.connect(dest);
  if (room) {
    const send = ctx.createGain();
    send.gain.value = dbToLin(AMBIENCE_SEND_DB);
    master.connect(send);
    send.connect(room);
  }

  /* The breeze bed (wave 6) is the ambience's body; it owns its own
     room send, so it is started dry into ambBus. */
  const wind = startGardenWind(ctx, ambBus, null, t0);

  /* Water trickle: looped pink noise in a wandering band, swelling
     with gusts on its own gain node (the LFO owns the base gain). */
  const waterFilter = ctx.createBiquadFilter();
  waterFilter.type = "bandpass";
  waterFilter.frequency.setValueAtTime(1100, t0);
  waterFilter.Q.setValueAtTime(0.6, t0);
  const waterGain = ctx.createGain();
  waterGain.gain.setValueAtTime(WATER_REST, t0);
  const waterSwell = ctx.createGain();
  waterSwell.gain.setValueAtTime(1, t0);
  waterFilter.connect(waterGain);
  waterGain.connect(waterSwell);
  waterSwell.connect(ambBus);
  const waterSource = ctx.createBufferSource();
  waterSource.buffer = brushBuffer(ctx);
  waterSource.loop = true;
  waterSource.playbackRate.value = 0.5;
  waterSource.connect(waterFilter);
  waterSource.start(t0, Math.random() * 1.5);

  const waterGainLfo = ctx.createOscillator();
  waterGainLfo.type = "sine";
  waterGainLfo.frequency.setValueAtTime(0.06, t0);
  const waterGainDepth = ctx.createGain();
  waterGainDepth.gain.setValueAtTime(WATER_REST * 0.4, t0);
  waterGainLfo.connect(waterGainDepth);
  waterGainDepth.connect(waterGain.gain);
  waterGainLfo.start(t0);

  const waterFilterLfo = ctx.createOscillator();
  waterFilterLfo.type = "sine";
  waterFilterLfo.frequency.setValueAtTime(0.045, t0);
  const waterFilterDepth = ctx.createGain();
  waterFilterDepth.gain.setValueAtTime(150, t0);
  waterFilterLfo.connect(waterFilterDepth);
  waterFilterDepth.connect(waterFilter.frequency);
  waterFilterLfo.start(t0);

  /* Breathing drone: D2 sine plus D3 triangle under a dark lowpass,
     swell gain following gusts so the bed visibly breathes with them. */
  const droneFilter = ctx.createBiquadFilter();
  droneFilter.type = "lowpass";
  droneFilter.frequency.setValueAtTime(300, t0);
  droneFilter.Q.setValueAtTime(0.7, t0);
  const droneGain = ctx.createGain();
  droneGain.gain.setValueAtTime(DRONE_REST, t0);
  const droneSwell = ctx.createGain();
  droneSwell.gain.setValueAtTime(1, t0);
  droneFilter.connect(droneGain);
  droneGain.connect(droneSwell);
  droneSwell.connect(ambBus);
  const droneOscs: OscillatorNode[] = [];
  const makeDroneOsc = (hz: number, type: OscillatorType, level: number): void => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(snapToDorian(hz), t0);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, t0);
    osc.connect(gain);
    gain.connect(droneFilter);
    osc.start(t0);
    droneOscs.push(osc);
  };
  makeDroneOsc(midiToHz(38), "sine", 0.8);
  makeDroneOsc(midiToHz(50), "triangle", 0.3);

  const droneLfo = ctx.createOscillator();
  droneLfo.type = "sine";
  droneLfo.frequency.setValueAtTime(0.05, t0);
  const droneLfoDepth = ctx.createGain();
  droneLfoDepth.gain.setValueAtTime(DRONE_REST * 0.25, t0);
  droneLfo.connect(droneLfoDepth);
  droneLfoDepth.connect(droneGain.gain);
  droneLfo.start(t0);

  /* --- Note and event builders -------------------------------------- */
  let stopped = false;
  let disposed = false;
  let activeNoteVoices = 0;
  let lastEventNoteAt = -Infinity;
  let lastBloomNoteAt = -Infinity;

  const pannerAt = (pan: number, at: number): AudioNode => {
    if (typeof ctx.createStereoPanner !== "function" || pan === 0) {
      return ambBus;
    }
    const node = ctx.createStereoPanner();
    node.pan.setValueAtTime(pan, at);
    node.connect(ambBus);
    return node;
  };

  const disconnectVoice = (nodes: AudioNode[]): void => {
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
  };

  /** One kalimba note: bright fast attack, long exponential ring. */
  const kalimbaNote = (at: number, hz: number, pan: number, peak: number, decayS: number): void => {
    if (activeNoteVoices >= MAX_NOTE_VOICES) {
      return;
    }
    activeNoteVoices += 1;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, at + decayS);
    const panNode = pannerAt(pan, at);
    env.connect(panNode);

    const fund = ctx.createOscillator();
    fund.type = "triangle";
    fund.frequency.setValueAtTime(hz, at);
    fund.connect(env);
    const octave = ctx.createOscillator();
    octave.type = "sine";
    octave.frequency.setValueAtTime(hz * 2, at);
    const octaveGain = ctx.createGain();
    octaveGain.gain.setValueAtTime(0.16, at);
    octave.connect(octaveGain);
    octaveGain.connect(env);

    const endAt = at + decayS + 0.05;
    let ended = 0;
    const onOneEnd = (): void => {
      ended += 1;
      if (ended >= 2) {
        activeNoteVoices = Math.max(0, activeNoteVoices - 1);
        disconnectVoice([fund, octave, octaveGain, env, panNode]);
      }
    };
    fund.onended = onOneEnd;
    octave.onended = onOneEnd;
    fund.start(at);
    octave.start(at);
    fund.stop(endAt);
    octave.stop(endAt);
  };

  /** One distant bird syllable: a small FM-ish chirp with a wobble. */
  const birdSyllable = (at: number, baseHz: number, pan: number, peak: number): void => {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(baseHz, at);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 1.18, at + 0.04);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.94, at + 0.1);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 1.06, at + 0.16);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.19);
    const panNode = pannerAt(pan, at);
    osc.connect(env);
    env.connect(panNode);
    osc.onended = () => disconnectVoice([osc, env, panNode]);
    osc.start(at);
    osc.stop(at + 0.24);
  };

  const birdPhrase = (at: number): void => {
    const baseHz = 2600 + fx() * 800;
    const pan = (fx() * 2 - 1) * 0.3;
    const peak = BIRD_PEAK * (0.7 + fx() * 0.5);
    const syllables = 2 + Math.floor(fx() * 3);
    let t = at;
    for (let i = 0; i < syllables; i += 1) {
      birdSyllable(t, baseHz * (1 + (fx() * 2 - 1) * 0.05), pan, peak * (1 - i * 0.12));
      t += 0.15 + fx() * 0.1;
    }
  };

  /** One water droplet: a tiny falling sine plink under the trickle. */
  const droplet = (at: number): void => {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    const top = 880 + fx() * 260;
    osc.frequency.setValueAtTime(top, at);
    osc.frequency.exponentialRampToValueAtTime(top * 0.55, at + 0.07);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(DROPLET_PEAK * (0.7 + fx() * 0.5), at + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.13);
    const panNode = pannerAt((fx() * 2 - 1) * 0.25, at);
    osc.connect(env);
    env.connect(panNode);
    osc.onended = () => disconnectVoice([osc, env, panNode]);
    osc.start(at);
    osc.stop(at + 0.18);
  };

  /* --- Ambient event planning (seeded gaps, audio-clock times) ------ */
  let nextBirdAt = t0 + 10 + fx() * 8;
  let nextDropletAt = t0 + 5 + fx() * 5;
  let nextAmbientNoteAt = t0 + 4 + fx() * 5;

  const scheduleUntil = (horizonAbs: number): void => {
    if (stopped) {
      return;
    }
    let guard = 0;
    while (nextBirdAt <= horizonAbs && guard < 64) {
      guard += 1;
      birdPhrase(nextBirdAt);
      nextBirdAt += 18 + fx() * 24;
    }
    guard = 0;
    while (nextDropletAt <= horizonAbs && guard < 256) {
      guard += 1;
      droplet(nextDropletAt);
      nextDropletAt += 6 + fx() * 10;
    }
    guard = 0;
    while (nextAmbientNoteAt <= horizonAbs && guard < 128) {
      guard += 1;
      const seed = Math.floor(fx() * 4294967296) >>> 0;
      const pitch = kalimbaPitchForSeed("ambient", seed);
      kalimbaNote(nextAmbientNoteAt, pitch.hz, pitch.pan, KALIMBA_PEAK * 0.8, 1.6 + fx() * 0.9);
      nextAmbientNoteAt += 7 + fx() * 8;
    }
  };

  const masterLevelAt = (t: number): number => {
    if (t <= t0) {
      return 0;
    }
    return clamp01Amb((t - t0) / AMBIENCE_FADE_IN_S);
  };

  const disposeMaster = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    disconnectVoice([
      waterSource, waterFilter, waterGain, waterSwell,
      waterGainLfo, waterGainDepth, waterFilterLfo, waterFilterDepth,
      droneFilter, droneGain, droneSwell, droneLfo, droneLfoDepth,
      ambBus, duckGain, master, ...droneOscs,
    ]);
  };

  let endedSources = 0;
  const onSourceEnd = (): void => {
    endedSources += 1;
    /* water + two drone oscillators end together at release */
    if (endedSources >= 3) {
      disposeMaster();
    }
  };
  waterSource.onended = onSourceEnd;
  for (const osc of droneOscs) {
    osc.onended = onSourceEnd;
  }

  const release = (at: number, fadeS: number): void => {
    const cur = masterLevelAt(at);
    master.gain.cancelScheduledValues(at);
    master.gain.setValueAtTime(cur, at);
    master.gain.linearRampToValueAtTime(0, at + fadeS);
    const stopAt = at + fadeS + 0.15;
    for (const src of [waterSource, waterGainLfo, waterFilterLfo, droneLfo, ...droneOscs]) {
      try {
        src.stop(stopAt);
      } catch {
        // already stopped
      }
    }
    if (fadeS > 0.3) {
      wind.fadeOut(at);
    } else {
      wind.stop(at);
    }
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const tickTimer = (): void => {
    timer = null;
    if (stopped) {
      return;
    }
    scheduleUntil(ctx.currentTime + AMBIENCE_LOOKAHEAD_S);
    timer = setTimeout(tickTimer, AMBIENCE_TICK_MS);
  };
  if (live) {
    scheduleUntil(t0 + AMBIENCE_LOOKAHEAD_S);
    timer = setTimeout(tickTimer, AMBIENCE_TICK_MS);
  }

  let ducked = false;

  const handle: GardenAmbienceHandle = {
    get stopped(): boolean {
      return stopped;
    },
    gust(strength: number, atTime?: number): void {
      if (stopped) {
        return;
      }
      const s = clamp01Amb(strength);
      const t = atTime ?? ctx.currentTime;
      wind.gust(s, t);
      const swellTo = (param: AudioParam, peak: number, rest: number): void => {
        param.cancelScheduledValues(t);
        param.setValueAtTime(rest, t);
        param.linearRampToValueAtTime(peak, t + 1.15);
        param.setValueAtTime(peak, t + 1.75);
        param.linearRampToValueAtTime(rest, t + 4.65);
      };
      swellTo(waterSwell.gain, 1 + s * 2, 1);
      swellTo(droneSwell.gain, 1 + s * 0.8, 1);
    },
    sprout(seed: number, atTime?: number): void {
      if (stopped) {
        return;
      }
      const t = atTime ?? ctx.currentTime;
      if (t - lastEventNoteAt < EVENT_NOTE_MIN_GAP_S) {
        return;
      }
      lastEventNoteAt = t;
      const pitch = kalimbaPitchForSeed("sprout", seed);
      kalimbaNote(t, pitch.hz, pitch.pan, KALIMBA_PEAK, 1.5 + (seed % 5) * 0.18);
    },
    grow(seed: number, atTime?: number): void {
      if (stopped) {
        return;
      }
      const t = atTime ?? ctx.currentTime;
      if (t - lastEventNoteAt < EVENT_NOTE_MIN_GAP_S) {
        return;
      }
      lastEventNoteAt = t;
      const pitch = kalimbaPitchForSeed("grow", seed);
      kalimbaNote(t, pitch.hz, pitch.pan, KALIMBA_PEAK * 0.55, 1.1);
    },
    bloom(seed: number, atTime?: number): void {
      if (stopped) {
        return;
      }
      const t = atTime ?? ctx.currentTime;
      if (t - lastBloomNoteAt < BLOOM_NOTE_MIN_GAP_S) {
        return;
      }
      lastBloomNoteAt = t;
      lastEventNoteAt = t;
      const pitch = kalimbaPitchForSeed("bloom", seed);
      kalimbaNote(t, pitch.hz, pitch.pan, KALIMBA_PEAK * 1.25, 2.2);
      kalimbaNote(t + 0.12, kalimbaFifthHz(pitch.hz), pitch.pan * 0.5, KALIMBA_PEAK * 0.8, 1.7);
    },
    duckTyping(active: boolean, atTime?: number): void {
      if (stopped || ducked === active) {
        return;
      }
      ducked = active;
      const t = atTime ?? ctx.currentTime;
      const param = duckGain.gain;
      param.cancelScheduledValues(t);
      param.setValueAtTime(active ? 1 : AMBIENCE_DUCK_GAIN, t);
      param.linearRampToValueAtTime(active ? AMBIENCE_DUCK_GAIN : 1, t + (active ? 0.3 : 0.9));
    },
    scheduleUntil,
    finishAt(absTime: number): void {
      if (stopped) {
        return;
      }
      stopped = true;
      clearTimer();
      const fadeStart = Math.max(t0, absTime - 1.6);
      release(fadeStart, Math.max(0.05, absTime - fadeStart));
    },
    fadeOut(atTime?: number): void {
      if (stopped) {
        return;
      }
      stopped = true;
      clearTimer();
      release(atTime ?? ctx.currentTime, 1.6);
    },
    stop(atTime?: number): void {
      if (stopped) {
        return;
      }
      stopped = true;
      clearTimer();
      release(atTime ?? ctx.currentTime, 0.28);
    },
  };
  return handle;
}
