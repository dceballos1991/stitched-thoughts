import type { ReactNode } from "react";
import { vi } from "vitest";
import { SoundContext, type SoundApi } from "@/ui/sound/provider";
import type { GardenApi } from "@/ui/sound/garden";
import type { BrushVoiceHandle } from "@/ui/sound/engine";
import type { BrushVoiceParams, SoundName, SoundPlayOptions, VoiceName } from "@/styles/sound-tokens";

export interface RecordedPlay {
  name: SoundName;
  opts: SoundPlayOptions | undefined;
}

export interface RecordedVoice {
  name: VoiceName;
  updates: BrushVoiceParams[];
  stopped: boolean;
}

export interface RecordedGardenCall {
  method: "sprout" | "grow" | "bloom" | "seeds" | "gust" | "activity" | "type" | "duckTyping" | "enterGarden" | "leaveGarden";
  args: readonly unknown[];
}

/** A fake sound api that records plays, ducks and music events instead of sounding. */
export function makeFakeSound(overrides: Partial<SoundApi> = {}) {
  const plays: RecordedPlay[] = [];
  const ducks: { reason: "typing" | "sheet"; active: boolean }[] = [];
  const events: string[] = [];
  const voices: RecordedVoice[] = [];
  const gardenCalls: RecordedGardenCall[] = [];
  const garden: GardenApi = {
    sprout: vi.fn((species: string, seed: number) => {
      gardenCalls.push({ method: "sprout", args: [species, seed] });
      return true;
    }),
    grow: vi.fn((species: string, seed: number) => {
      gardenCalls.push({ method: "grow", args: [species, seed] });
      return true;
    }),
    bloom: vi.fn((seed: number) => {
      gardenCalls.push({ method: "bloom", args: [seed] });
      return true;
    }),
    seeds: vi.fn(() => {
      gardenCalls.push({ method: "seeds", args: [] });
      return true;
    }),
    gust: vi.fn((strength: number) => {
      gardenCalls.push({ method: "gust", args: [strength] });
      return true;
    }),
    activity: vi.fn((active: boolean) => {
      gardenCalls.push({ method: "activity", args: [active] });
    }),
    type: vi.fn((kind: string) => {
      gardenCalls.push({ method: "type", args: [kind] });
      return true;
    }),
    duckTyping: vi.fn((active: boolean) => {
      gardenCalls.push({ method: "duckTyping", args: [active] });
    }),
    enterGarden: vi.fn(() => {
      gardenCalls.push({ method: "enterGarden", args: [] });
    }),
    leaveGarden: vi.fn(() => {
      gardenCalls.push({ method: "leaveGarden", args: [] });
    }),
  };
  const api: SoundApi = {
    play: vi.fn((name: SoundName, opts?: SoundPlayOptions) => {
      plays.push({ name, opts });
      return true;
    }),
    startVoice: vi.fn((name: VoiceName): BrushVoiceHandle | null => {
      const recorded: RecordedVoice = { name, updates: [], stopped: false };
      voices.push(recorded);
      return {
        update: (params: BrushVoiceParams) => {
          recorded.updates.push(params);
        },
        stop: () => {
          recorded.stopped = true;
        },
      };
    }),
    garden,
    setting: "sounds",
    setSetting: vi.fn(),
    musicDuck: vi.fn((reason: "typing" | "sheet", active: boolean) => {
      ducks.push({ reason, active });
    }),
    musicEvent: vi.fn((name: "thread-knotted") => {
      events.push(name);
    }),
    focusOnlyHover: false,
    reducedMotion: false,
    ...overrides,
  };
  return {
    api,
    plays,
    ducks,
    events,
    voices,
    gardenCalls,
    gardenMethods: () => gardenCalls.map((call) => call.method),
    names: () => plays.map((play) => play.name),
    count: (name: SoundName) => plays.filter((play) => play.name === name).length,
  };
}

export function FakeSoundProvider({ api, children }: { api: SoundApi; children: ReactNode }) {
  return <SoundContext.Provider value={api}>{children}</SoundContext.Provider>;
}
