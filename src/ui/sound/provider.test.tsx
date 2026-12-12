import { useEffect } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOUND_STORAGE_KEY } from "@/styles/sound-tokens";
import { SoundProvider, useSound, type SoundApi } from "./provider";
import { SoundToggle } from "./sound-toggle";
import { installFakeAudioContext } from "./fake-audio.test-util";

let captured: SoundApi | null = null;

function Probe() {
  const api = useSound();
  useEffect(() => {
    captured = api;
  });
  return <div>{api.setting}</div>;
}

describe("SoundProvider", () => {
  let restore: () => void;

  beforeEach(() => {
    restore = installFakeAudioContext();
    captured = null;
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    restore();
    vi.restoreAllMocks();
  });

  it("defaults to sounds and persists every change under st-sound", () => {
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    expect(screen.getByText("sounds")).toBeTruthy();
    expect(captured?.setting).toBe("sounds");

    act(() => captured?.setSetting("music"));
    expect(localStorage.getItem(SOUND_STORAGE_KEY)).toBe("music");
    expect(captured?.setting).toBe("music");

    act(() => captured?.setSetting("off"));
    expect(localStorage.getItem(SOUND_STORAGE_KEY)).toBe("off");
    expect(captured?.setting).toBe("off");
  });

  it("reads the stored setting on mount, falling back to sounds", () => {
    localStorage.setItem(SOUND_STORAGE_KEY, "music");
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    expect(captured?.setting).toBe("music");
  });

  it("falls back to sounds for an unknown stored value", () => {
    localStorage.setItem(SOUND_STORAGE_KEY, "loud");
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    expect(captured?.setting).toBe("sounds");
  });

  it("throws when useSound is used outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/SoundProvider/);
  });

  it("plays nothing while the setting is off", () => {
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    act(() => {
      document.dispatchEvent(new window.Event("pointerdown"));
    });
    let sounded = true;
    act(() => {
      sounded = captured?.play("type.letter") ?? false;
    });
    expect(sounded).toBe(true);

    act(() => captured?.setSetting("off"));
    act(() => {
      sounded = captured?.play("type.letter", { force: true }) ?? false;
    });
    expect(sounded).toBe(false);
  });

  it("coalesces rapid sound-toggle clicks instead of forcing every burst (sound#13)", () => {
    render(
      <SoundProvider>
        <SoundToggle />
      </SoundProvider>,
    );
    const win = window as unknown as { __soundLog?: string[] };
    win.__soundLog = [];
    act(() => {
      document.dispatchEvent(new window.Event("pointerdown"));
    });
    const button = screen.getByRole("button", { name: /^sound: sounds on\./ });
    act(() => {
      button.click();
    });
    act(() => {
      button.click();
    });
    act(() => {
      button.click();
    });
    const toggleBursts = (win.__soundLog ?? []).filter((entry) => entry.startsWith("sound."));
    expect(toggleBursts.length).toBe(1);
  });

  it("exposes the reduced-motion flag and gates hover plays to keyboard focus", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    try {
      render(
        <SoundProvider>
          <Probe />
        </SoundProvider>,
      );
      expect(captured?.focusOnlyHover).toBe(true);
      expect(captured?.reducedMotion).toBe(true);

      act(() => {
        document.dispatchEvent(new window.Event("pointerdown"));
      });
      let hover = true;
      let keyboard = false;
      act(() => {
        hover = captured?.play("knot.hover", { thread: 1, via: "hover" }) ?? false;
        keyboard = captured?.play("knot.hover", { thread: 2, via: "keyboard" }) ?? false;
      });
      expect(hover).toBe(false);
      expect(keyboard).toBe(true);
    } finally {
      window.matchMedia = original;
    }
  });
});
