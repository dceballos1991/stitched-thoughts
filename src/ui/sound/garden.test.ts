import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DORIAN_TABLE, SOUND_TOKENS, type SoundName, type SoundPlayOptions } from "@/styles/sound-tokens";
import { SoundEngine } from "./engine";
import {
  GARDEN_TYPE_TOKENS,
  GardenScheduler,
  GardenTypingScheduler,
  bloomParams,
  gardenTypeKindForSound,
  kalimbaFifthHz,
  kalimbaPitchForSeed,
  speciesRegister,
  sproutParams,
} from "./garden";
import { playRecipe, startGardenAmbience } from "./recipes";
import { FakeAudioContext, installFakeAudioContext } from "./fake-audio.test-util";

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

function bufferSourceCount(name: SoundName, opts?: SoundPlayOptions): number {
  const ctx = new FakeAudioContext();
  const sources = vi.spyOn(ctx, "createBufferSource");
  const dest = ctx.createGain();
  playRecipe(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, name, opts);
  return sources.mock.calls.length;
}

describe("sproutParams determinism", () => {
  it("lands the same plant on the same voice every time", () => {
    expect(sproutParams("herb", 7411)).toEqual(sproutParams("herb", 7411));
    expect(sproutParams("tree", 777)).toEqual(sproutParams("tree", 777));
  });

  it("normalizes species casing and whitespace", () => {
    expect(sproutParams(" Herb ", 7411)).toEqual(sproutParams("herb", 7411));
  });

  it("varies pitch with the seed across a planting", () => {
    const pitches = new Set<number | null>();
    for (let seed = 1; seed <= 24; seed += 1) {
      pitches.add(sproutParams("herb", seed).hz);
    }
    expect([...pitches].filter((hz) => hz !== null).length).toBeGreaterThanOrEqual(4);
  });

  it("keeps species in their own registers: tree woody-low, flower airy-high", () => {
    for (const seed of [1, 2, 3, 42, 777, 31337]) {
      const tree = sproutParams("tree", seed);
      const flower = sproutParams("flower", seed);
      expect(tree.hz).not.toBeNull();
      expect(flower.hz).not.toBeNull();
      expect(tree.hz as number).toBeLessThan(flower.hz as number);
      expect(tree.tickHz).toBeLessThan(flower.tickHz);
    }
  });

  it("snaps every pitched voice to D Dorian", () => {
    const species = ["tree", "bush", "vine", "creeper", "reed", "grass", "herb", "seedhead", "bud", "umbel", "flower"];
    for (const name of species) {
      for (const seed of [1, 7, 42, 999, 31337]) {
        const p = sproutParams(name, seed);
        expect(p.hz, `${name}/${seed}`).not.toBeNull();
        expect(DORIAN_HZ.has(p.hz as number), `${name}/${seed} hz`).toBe(true);
        expect(DORIAN_HZ.has(p.bodyHz as number), `${name}/${seed} body`).toBe(true);
      }
    }
  });

  it("gives stone and pebbles a dry tick and no pluck", () => {
    for (const name of ["stone", "pebbles"]) {
      const p = sproutParams(name, 42);
      expect(p.hz).toBeNull();
      expect(p.bodyHz).toBeNull();
      expect(p.midi).toBeNull();
      expect(p.tickHz).toBeGreaterThan(0);
    }
  });

  it("rests unknown species in the middle range instead of failing", () => {
    const p = sproutParams("moss", 5);
    expect(p.hz).not.toBeNull();
    expect(speciesRegister("moss").midiMin).toBe(62);
    expect(speciesRegister("moss").midiMax).toBe(71);
  });
});

describe("bloomParams determinism", () => {
  it("lands the same flower on the same bloom every time, in D Dorian", () => {
    const a = bloomParams(555);
    expect(a).toEqual(bloomParams(555));
    expect(DORIAN_HZ.has(a.hz)).toBe(true);
    expect(DORIAN_HZ.has(a.fifthHz)).toBe(true);
    expect(a.midi).toBeGreaterThanOrEqual(69);
    expect(a.midi).toBeLessThanOrEqual(79);
  });

  it("varies across seeds", () => {
    const pitches = new Set<number>();
    for (let seed = 1; seed <= 16; seed += 1) {
      pitches.add(bloomParams(seed).hz);
    }
    expect(pitches.size).toBeGreaterThanOrEqual(3);
  });
});

describe("garden recipes", () => {
  it("voices a seeded sprout deterministically: pluck over its sub-octave body", () => {
    const opts: SoundPlayOptions = { garden: { species: "herb", seed: 7411 } };
    const first = oscillatorFrequencies("garden.sprout", opts);
    const second = oscillatorFrequencies("garden.sprout", opts);
    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    for (const hz of first) {
      expect(DORIAN_HZ.has(hz)).toBe(true);
    }
    expect(first[0] as number).toBeGreaterThan(first[1] as number);
  });

  it("varies the seeded sprout pitch across seeds, always in D Dorian", () => {
    const voices = new Set<string>();
    for (let seed = 1; seed <= 10; seed += 1) {
      const freqs = oscillatorFrequencies("garden.sprout", { garden: { species: "herb", seed } });
      expect(freqs).toHaveLength(2);
      for (const hz of freqs) {
        expect(DORIAN_HZ.has(hz)).toBe(true);
      }
      voices.add(freqs.join(","));
    }
    expect(voices.size).toBeGreaterThanOrEqual(3);
  });

  it("gives a stone sprout no oscillators, just the dry tick", () => {
    expect(oscillatorFrequencies("garden.sprout", { garden: { species: "stone", seed: 42 } })).toEqual([]);
    expect(bufferSourceCount("garden.sprout", { garden: { species: "stone", seed: 42 } })).toBeGreaterThan(0);
  });

  it("voices a seeded bloom deterministically: fundamental, octave ghost, fifth", () => {
    const opts: SoundPlayOptions = { garden: { seed: 555 } };
    const first = oscillatorFrequencies("garden.bloom", opts);
    expect(first).toEqual(oscillatorFrequencies("garden.bloom", opts));
    expect(first).toHaveLength(3);
    for (const hz of first) {
      expect(DORIAN_HZ.has(hz)).toBe(true);
    }
  });

  it("still voices every garden cue with no garden options (the kit path)", () => {
    expect(oscillatorFrequencies("garden.sprout")).toHaveLength(2);
    expect(oscillatorFrequencies("garden.bloom")).toHaveLength(3);
    expect(bufferSourceCount("garden.rustle")).toBeGreaterThanOrEqual(4);
    expect(bufferSourceCount("garden.seeds")).toBeGreaterThanOrEqual(3);
  });
});

describe("GardenScheduler rate limiting", () => {
  it("ticks a lone sprout, then rests for a second", () => {
    const scheduler = new GardenScheduler();
    expect(scheduler.trySprout(0)).toBe("garden.sprout");
    expect(scheduler.trySprout(999)).toBeNull();
    expect(scheduler.trySprout(1000)).toBe("garden.sprout");
  });

  it("merges a fast burst into one rustle instead of machine-gunning", () => {
    const scheduler = new GardenScheduler();
    expect(scheduler.trySprout(0)).toBe("garden.sprout");
    expect(scheduler.trySprout(400)).toBeNull();
    expect(scheduler.trySprout(800)).toBe("garden.rustle");
    /* just after the rustle the garden rests, then ticks resume */
    expect(scheduler.trySprout(1200)).toBeNull();
    expect(scheduler.trySprout(1800)).toBe("garden.sprout");
  });

  it("sounds at most tick-rustle-tick across a 2 s machine-gun burst", () => {
    const scheduler = new GardenScheduler();
    const sounded: string[] = [];
    for (let at = 0; at <= 1900; at += 100) {
      const cue = scheduler.trySprout(at);
      if (cue !== null) {
        sounded.push(cue);
      }
    }
    expect(sounded).toEqual(["garden.sprout", "garden.rustle", "garden.sprout"]);
  });

  it("rest-spaces a second rustle while letting blooms stay rare", () => {
    const scheduler = new GardenScheduler();
    expect(scheduler.tryBloom(0)).toBe(true);
    expect(scheduler.tryBloom(2000)).toBe(false);
    expect(scheduler.tryBloom(3999)).toBe(false);
    expect(scheduler.tryBloom(4000)).toBe(true);
    expect(scheduler.trySeeds(0)).toBe(true);
    expect(scheduler.trySeeds(3000)).toBe(false);
    expect(scheduler.trySeeds(6000)).toBe(true);
  });

  it("clamps gust strength, rests between swells, and never spends a window on zero", () => {
    const scheduler = new GardenScheduler();
    expect(scheduler.tryGust(0.5, 0)).toBe(0.5);
    expect(scheduler.tryGust(0.9, 3000)).toBe(0);
    expect(scheduler.tryGust(2, 7000)).toBe(1);
    expect(scheduler.tryGust(0, 14000)).toBe(0);
    expect(scheduler.tryGust(Number.NaN, 14000)).toBe(0);
    expect(scheduler.tryGust(0.5, 14000)).toBe(0.5);
    expect(scheduler.tryGust(-1, 21000)).toBe(0);
  });

  it("reset clears every window (the sound-off path)", () => {
    const scheduler = new GardenScheduler();
    expect(scheduler.trySprout(0)).toBe("garden.sprout");
    expect(scheduler.tryBloom(0)).toBe(true);
    scheduler.reset();
    expect(scheduler.trySprout(10)).toBe("garden.sprout");
    expect(scheduler.tryBloom(10)).toBe(true);
  });
});

describe("GardenTypingScheduler", () => {
  it("spaces each key class by its own minimum", () => {
    const scheduler = new GardenTypingScheduler();
    expect(scheduler.tryTap("letter", 0)).toBe(true);
    expect(scheduler.tryTap("letter", 109)).toBe(false);
    expect(scheduler.tryTap("letter", 110)).toBe(true);
    expect(scheduler.tryTap("space", 150)).toBe(true);
    expect(scheduler.tryTap("space", 200)).toBe(false);
    expect(scheduler.tryTap("newline", 300)).toBe(true);
    expect(scheduler.tryTap("newline", 400)).toBe(false);
    expect(scheduler.tryTap("erase", 500)).toBe(true);
  });

  it("caps letters-plus-punct at six sounded taps per rolling second", () => {
    const scheduler = new GardenTypingScheduler();
    let sounded = 0;
    /* 15 chars/s for three seconds, letters only */
    for (let at = 0; at <= 3000; at += 66) {
      if (scheduler.tryTap("letter", at)) {
        sounded += 1;
      }
    }
    expect(sounded).toBeLessThanOrEqual(20);
    expect(sounded).toBeGreaterThan(10);
  });

  it("lets spaces bypass the letter burst cap but not their own spacing", () => {
    const scheduler = new GardenTypingScheduler();
    for (let i = 0; i < 6; i += 1) {
      expect(scheduler.tryTap("letter", i * 120)).toBe(true);
    }
    /* burst full for letters, but a space still sounds */
    expect(scheduler.tryTap("letter", 720)).toBe(false);
    expect(scheduler.tryTap("space", 720)).toBe(true);
  });

  it("reset clears every window (the sound-off path)", () => {
    const scheduler = new GardenTypingScheduler();
    expect(scheduler.tryTap("letter", 0)).toBe(true);
    scheduler.reset();
    expect(scheduler.tryTap("letter", 10)).toBe(true);
  });
});

describe("garden typing tokens and mapping", () => {
  it("sits every garden tap under its page typing counterpart", () => {
    expect(SOUND_TOKENS["garden.type.letter"].gainDb).toBeLessThan(SOUND_TOKENS["type.letter"].gainDb);
    expect(SOUND_TOKENS["garden.type.space"].gainDb).toBeLessThan(SOUND_TOKENS["type.space"].gainDb);
    expect(SOUND_TOKENS["garden.type.newline"].gainDb).toBeLessThan(SOUND_TOKENS["type.newline"].gainDb);
    expect(SOUND_TOKENS["garden.type.erase"].gainDb).toBeLessThan(SOUND_TOKENS["type.erase"].gainDb);
    expect(SOUND_TOKENS["garden.type.punct"].gainDb).toBeLessThan(SOUND_TOKENS["type.punct"].gainDb);
  });

  it("keeps per-kind rate limits (no shared lockout swallowing spaces)", () => {
    for (const name of Object.values(GARDEN_TYPE_TOKENS)) {
      expect(SOUND_TOKENS[name].group).toBeUndefined();
      expect(SOUND_TOKENS[name].minIntervalMs).toBeGreaterThanOrEqual(100);
    }
  });

  it("maps page typing names to garden kinds and nothing else", () => {
    expect(gardenTypeKindForSound("type.letter")).toBe("letter");
    expect(gardenTypeKindForSound("type.space")).toBe("space");
    expect(gardenTypeKindForSound("type.punct")).toBe("punct");
    expect(gardenTypeKindForSound("type.newline")).toBe("newline");
    expect(gardenTypeKindForSound("type.erase")).toBe("erase");
    expect(gardenTypeKindForSound("type.limit")).toBeNull();
    expect(gardenTypeKindForSound("day.seal")).toBeNull();
    expect(gardenTypeKindForSound("garden.sprout")).toBeNull();
  });

  it("voices every garden tap with noise, and any oscillators snapped to D Dorian", () => {
    for (const name of Object.values(GARDEN_TYPE_TOKENS)) {
      expect(bufferSourceCount(name)).toBeGreaterThan(0);
      for (const hz of oscillatorFrequencies(name)) {
        expect(DORIAN_HZ.has(hz), `${name} at ${hz}Hz`).toBe(true);
      }
    }
    /* space, punct and newline always carry a tone; erase is noise-only */
    for (const name of ["garden.type.space", "garden.type.punct", "garden.type.newline"] as SoundName[]) {
      expect(oscillatorFrequencies(name).length).toBeGreaterThan(0);
    }
    /* letters draw twig/pebble/leaf branches; tones appear across takes */
    const letterFreqs = Array.from({ length: 8 }, () => oscillatorFrequencies("garden.type.letter")).flat();
    expect(letterFreqs.length).toBeGreaterThan(0);
    for (const hz of letterFreqs) {
      expect(DORIAN_HZ.has(hz)).toBe(true);
    }
  });
});

describe("kalimba pitches", () => {
  it("lands the same seed on the same pitch, in the pentatonic field", () => {
    for (const kind of ["ambient", "sprout", "grow", "bloom"] as const) {
      expect(kalimbaPitchForSeed(kind, 4242)).toEqual(kalimbaPitchForSeed(kind, 4242));
      expect(DORIAN_HZ.has(kalimbaPitchForSeed(kind, 4242).hz)).toBe(true);
    }
    expect(kalimbaPitchForSeed("bloom", 555).midi).toBeGreaterThanOrEqual(64);
    expect(DORIAN_HZ.has(kalimbaFifthHz(kalimbaPitchForSeed("bloom", 555).hz))).toBe(true);
  });

  it("varies across seeds and keeps pan gentle", () => {
    const midis = new Set<number>();
    for (let seed = 1; seed <= 24; seed += 1) {
      const pitch = kalimbaPitchForSeed("sprout", seed);
      midis.add(pitch.midi);
      expect(Math.abs(pitch.pan)).toBeLessThanOrEqual(0.22);
    }
    expect(midis.size).toBeGreaterThanOrEqual(3);
  });
});

describe("startGardenAmbience", () => {
  it("schedules birds, droplets and notes ahead on the audio clock", () => {
    const ctx = new FakeAudioContext();
    const creates = vi.spyOn(ctx, "createOscillator");
    const dest = ctx.createGain();
    const ambience = startGardenAmbience(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, 0, 1234);
    ambience.scheduleUntil(60);
    /* a minute of scheduled ambience creates well over the drone pair */
    expect(creates.mock.calls.length).toBeGreaterThan(20);
    ambience.finishAt(60);
    expect(ambience.stopped).toBe(true);
    /* scheduling after finish is a no-op */
    const before = creates.mock.calls.length;
    ambience.scheduleUntil(120);
    expect(creates.mock.calls.length).toBe(before);
  });

  it("rate-limits growth answers and caps sounding note voices", () => {
    const ctx = new FakeAudioContext();
    const creates = vi.spyOn(ctx, "createOscillator");
    const dest = ctx.createGain();
    const ambience = startGardenAmbience(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, 0, 99);
    ambience.sprout(7411, 1);
    const afterFirst = creates.mock.calls.length;
    ambience.sprout(90210, 1.2);
    ambience.grow(777, 1.5);
    expect(creates.mock.calls.length).toBe(afterFirst);
    ambience.bloom(555, 3);
    expect(creates.mock.calls.length).toBeGreaterThan(afterFirst);
    ambience.stop(4);
    ambience.sprout(1, 5);
    expect(ambience.stopped).toBe(true);
  });

  it("ducks once per fast-typing episode and releases", () => {
    const ctx = new FakeAudioContext();
    const dest = ctx.createGain();
    const ambience = startGardenAmbience(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, null, 0, 7);
    ambience.duckTyping(true, 1);
    ambience.duckTyping(true, 2);
    ambience.duckTyping(false, 3);
    ambience.duckTyping(false, 4);
    ambience.stop(5);
  });
});

describe("SoundEngine garden voices", () => {
  let restore: () => void;
  const engines: SoundEngine[] = [];

  beforeEach(() => {
    restore = installFakeAudioContext();
    delete (window as unknown as { __soundLog?: string[] }).__soundLog;
  });

  afterEach(() => {
    engines.splice(0).forEach((engine) => engine.dispose());
    restore();
    vi.useRealTimers();
  });

  function engine(): SoundEngine {
    const created = new SoundEngine();
    engines.push(created);
    return created;
  }

  function soundLog(): string[] {
    return (window as unknown as { __soundLog?: string[] }).__soundLog ?? [];
  }

  it("stays silent before a gesture and builds no context (the toggle path)", () => {
    const sound = engine();
    expect(sound.gardenSprout("herb", 7411)).toBe(false);
    expect(sound.gardenBloom(555)).toBe(false);
    expect(sound.gardenSeeds()).toBe(false);
    expect(sound.gardenGust(0.6)).toBe(false);
    sound.gardenActivity(true);
    expect(FakeAudioContext.instances).toBe(0);
  });

  it("sprouts after unlock, rate-limits the next tick, and starts the breeze bed once", () => {
    const sound = engine();
    sound.unlock();
    expect(sound.gardenSprout("herb", 7411)).toBe(true);
    expect(FakeAudioContext.instances).toBe(1);
    /* the garden scheduler absorbs the immediate repeat */
    expect(sound.gardenSprout("grass", 90210)).toBe(false);
    sound.gardenActivity(true);
    expect(soundLog().filter((entry) => entry === "garden.wind")).toHaveLength(1);
    expect(sound.gardenGust(0.6)).toBe(true);
    expect(sound.gardenGust(0.6)).toBe(false);
    sound.gardenActivity(false);
    /* waking again starts a fresh bed (the faded one released its nodes) */
    sound.gardenActivity(true);
    expect(soundLog().filter((entry) => entry === "garden.wind")).toHaveLength(2);
  });

  it("goes silent while sound is off or the tab is hidden, then sounds again", () => {
    vi.useFakeTimers();
    const sound = engine();
    sound.unlock();
    expect(sound.gardenSprout("herb", 7411)).toBe(true);
    sound.setSetting("off");
    expect(sound.gardenSprout("grass", 90210)).toBe(false);
    expect(sound.gardenBloom(555)).toBe(false);
    expect(sound.gardenSeeds()).toBe(false);
    expect(sound.gardenGust(0.6)).toBe(false);
    sound.setSetting("sounds");
    vi.advanceTimersByTime(1000);
    /* scheduler reset on off lets the garden sprout again at once */
    expect(sound.gardenSprout("herb", 7412)).toBe(true);
    sound.scheduler.setHidden(true);
    /* past both garden windows, so only the hidden gate can silence these */
    vi.advanceTimersByTime(6000);
    expect(sound.gardenBloom(556)).toBe(false);
    expect(sound.gardenGust(0.5)).toBe(false);
    sound.scheduler.setHidden(false);
  });

  it("stays silent after dispose", () => {
    const sound = engine();
    sound.unlock();
    sound.dispose();
    expect(sound.gardenSprout("herb", 7411)).toBe(false);
    expect(sound.gardenGust(0.6)).toBe(false);
    sound.gardenActivity(true);
  });

  it("taps garden typing after unlock, coalesces bursts, and goes silent when off", () => {
    const sound = engine();
    expect(sound.gardenType("letter")).toBe(false);
    sound.unlock();
    expect(sound.gardenType("letter")).toBe(true);
    /* the typing scheduler absorbs the immediate repeat */
    expect(sound.gardenType("letter")).toBe(false);
    expect(sound.gardenType("space")).toBe(true);
    expect(sound.gardenType("newline")).toBe(true);
    expect(soundLog().filter((entry) => entry === "garden.type.letter")).toHaveLength(1);
    sound.setSetting("off");
    expect(sound.gardenType("letter")).toBe(false);
    expect(sound.gardenType("space")).toBe(false);
  });

  it("answers grow beats through the ambience, rate-limited", () => {
    vi.useFakeTimers();
    const sound = engine();
    expect(sound.gardenGrow("herb", 7411)).toBe(false);
    sound.unlock();
    expect(sound.gardenGrow("herb", 7411)).toBe(true);
    expect(sound.gardenGrow("grass", 90210)).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(sound.gardenGrow("grass", 90210)).toBe(true);
    expect(soundLog().filter((entry) => entry === "garden.grow")).toHaveLength(2);
  });

  it("rests the page music inside the garden and brings it back on leave", async () => {
    const sound = engine();
    const musicStarts = (): number => soundLog().filter((entry) => entry === "music.start").length;
    const untilStarts = async (count: number): Promise<void> => {
      for (let i = 0; i < 150 && musicStarts() < count; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    sound.setSetting("music");
    sound.unlock();
    /* the music module loads lazily; let the import land */
    await untilStarts(1);
    expect(musicStarts()).toBe(1);
    sound.enterGarden();
    expect(soundLog()).toContain("garden.enter");
    /* turning the setting off and on inside the garden must not restart it */
    sound.setSetting("off");
    sound.setSetting("music");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(musicStarts()).toBe(1);
    sound.leaveGarden();
    await untilStarts(2);
    expect(musicStarts()).toBe(2);
  });
});
