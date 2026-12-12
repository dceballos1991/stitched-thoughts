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
  KNOT_BODY_HZ,
  RANDOMIZATION,
  SOUND_TOKENS,
  THREAD_PITCHES,
  snapToDorian,
  type SoundName,
  type SoundPlayOptions,
} from "@/styles/sound-tokens";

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
    osc.frequency.setValueAtTime(voice.freq, start);
    if (voice.freqEnd !== undefined && voice.glideMs !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(voice.freqEnd, start + voice.glideMs / 1000);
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
    default:
      break;
  }
}
