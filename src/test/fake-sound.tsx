import type { ReactNode } from "react";
import { vi } from "vitest";
import { SoundContext, type SoundApi } from "@/ui/sound/provider";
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

/** A fake sound api that records plays, ducks and music events instead of sounding. */
export function makeFakeSound(overrides: Partial<SoundApi> = {}) {
  const plays: RecordedPlay[] = [];
  const ducks: { reason: "typing" | "sheet"; active: boolean }[] = [];
  const events: string[] = [];
  const voices: RecordedVoice[] = [];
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
    names: () => plays.map((play) => play.name),
    count: (name: SoundName) => plays.filter((play) => play.name === name).length,
  };
}

export function FakeSoundProvider({ api, children }: { api: SoundApi; children: ReactNode }) {
  return <SoundContext.Provider value={api}>{children}</SoundContext.Provider>;
}
