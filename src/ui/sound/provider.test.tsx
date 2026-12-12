import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOUND_STORAGE_KEY } from "@/styles/sound-tokens";
import { SoundProvider, soundStorageKeyForAccount, useSound, type SoundApi } from "./provider";
import { SoundToggle } from "./sound-toggle";
import { FakeAudioContext, installFakeAudioContext } from "./fake-audio.test-util";

const SIGNED_OUT_KEY = `${SOUND_STORAGE_KEY}:signed-out`;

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

  // D-18 supersedes the old sounds-on default this test used to assert:
  // fresh storage starts silent and builds no AudioContext.
  it("defaults to off with no AudioContext, and persists under the per-account key", async () => {
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    expect(screen.getByText("off")).toBeTruthy();
    expect(captured?.setting).toBe("off");
    await waitFor(() => expect(captured?.storageKey).toBe(SIGNED_OUT_KEY));
    expect(captured?.accountId).toBeNull();
    expect(captured?.hasExplicitSetting).toBe(false);

    act(() => {
      document.dispatchEvent(new window.Event("pointerdown"));
    });
    let sounded = true;
    act(() => {
      sounded = captured?.play("type.letter") ?? false;
    });
    expect(sounded).toBe(false);
    expect(FakeAudioContext.instances).toBe(0);

    act(() => captured?.setSetting("music"));
    expect(localStorage.getItem(SIGNED_OUT_KEY)).toBe("music");
    expect(localStorage.getItem(SOUND_STORAGE_KEY)).toBeNull();
    expect(captured?.setting).toBe("music");
    expect(captured?.hasExplicitSetting).toBe(true);

    act(() => captured?.setSetting("off"));
    expect(localStorage.getItem(SIGNED_OUT_KEY)).toBe("off");
    expect(captured?.setting).toBe("off");
  });

  it("reads the signed-out account stored setting on mount", async () => {
    localStorage.setItem(SIGNED_OUT_KEY, "music");
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    expect(await screen.findByText("music")).toBeTruthy();
    expect(captured?.setting).toBe("music");
    expect(captured?.hasExplicitSetting).toBe(true);
  });

  it("falls back to off for an unknown stored value, with nothing explicit", async () => {
    localStorage.setItem(SIGNED_OUT_KEY, "loud");
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    await waitFor(() => expect(captured?.storageKey).toBe(SIGNED_OUT_KEY));
    expect(captured?.setting).toBe("off");
    expect(captured?.hasExplicitSetting).toBe(false);
  });

  it("keys accounts by sha256 hex, never the raw id", async () => {
    expect(await soundStorageKeyForAccount(null)).toBe(SIGNED_OUT_KEY);
    const key = await soundStorageKeyForAccount("account-a");
    expect(key).toMatch(/^st-sound:[0-9a-f]{64}$/);
    expect(key).not.toContain("account-a");
    expect(await soundStorageKeyForAccount("account-a")).toBe(key);
  });

  it("resets on account switch and never leaks one account setting to the next (S17)", async () => {
    const keyA = await soundStorageKeyForAccount("account-a");
    const keyB = await soundStorageKeyForAccount("account-b");
    localStorage.setItem(keyA, "music");
    const { rerender } = render(
      <SoundProvider accountId="account-a">
        <Probe />
      </SoundProvider>,
    );
    expect(await screen.findByText("music")).toBeTruthy();
    expect(captured?.storageKey).toBe(keyA);
    expect(captured?.hasExplicitSetting).toBe(true);

    rerender(
      <SoundProvider accountId="account-b">
        <Probe />
      </SoundProvider>,
    );
    await waitFor(() => expect(captured?.storageKey).toBe(keyB));
    expect(captured?.accountId).toBe("account-b");
    expect(captured?.setting).toBe("off");
    expect(captured?.hasExplicitSetting).toBe(false);

    act(() => captured?.setSetting("sounds"));
    expect(localStorage.getItem(keyB)).toBe("sounds");
    expect(localStorage.getItem(keyA)).toBe("music");

    rerender(
      <SoundProvider accountId="account-a">
        <Probe />
      </SoundProvider>,
    );
    expect(await screen.findByText("music")).toBeTruthy();
    expect(captured?.setting).toBe("music");
  });

  it("throws when useSound is used outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/SoundProvider/);
  });

  it("plays nothing while the setting is off", async () => {
    render(
      <SoundProvider>
        <Probe />
      </SoundProvider>,
    );
    await waitFor(() => expect(captured?.storageKey).toBe(SIGNED_OUT_KEY));
    act(() => {
      document.dispatchEvent(new window.Event("pointerdown"));
    });
    let sounded = true;
    act(() => {
      sounded = captured?.play("type.letter") ?? false;
    });
    expect(sounded).toBe(false);
    expect(FakeAudioContext.instances).toBe(0);

    act(() => captured?.setSetting("sounds"));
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

  it("the bell menu checks the current setting and choices coalesce switch sounds (sound#13)", async () => {
    const user = userEvent.setup();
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
    /* Fresh mounts start off (D-18): the bell names the current choice.
       The SDK menu content stays accessibility-hidden under jsdom (no
       layout to position it), so its items are read and pressed by
       role attribute + text rather than by role query. */
    const radio = (label: string) =>
      [...document.querySelectorAll('[role="menuitemradio"]')].find(
        (el) => el.textContent?.trim() === label,
      );
    const openRadio = async (label: string) => {
      if (radio(label) === undefined) {
        await user.click(screen.getByRole("button", { name: /^sound:/ }));
      }
      await screen.findByText(label);
      const found = radio(label);
      if (found === undefined) throw new Error(`no radio item ${label}`);
      return found as HTMLElement;
    };

    const button = screen.getByRole("button", { name: "sound: no sound." });
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    await user.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect((await openRadio("no sound.")).getAttribute("aria-checked")).toBe("true");
    expect(radio("sound effects.")?.getAttribute("aria-checked")).toBe("false");
    expect(radio("sound and music.")?.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(radio("sound effects.") as HTMLElement);
    expect(await screen.findByRole("button", { name: "sound: sound effects." })).toBeTruthy();

    fireEvent.click(await openRadio("sound and music."));
    expect(await screen.findByRole("button", { name: "sound: sound and music." })).toBeTruthy();

    /* Rapid choosing still coalesces into one switch burst (sound#13). */
    const toggleBursts = (win.__soundLog ?? []).filter((entry) => entry.startsWith("sound."));
    expect(toggleBursts.length).toBe(1);

    fireEvent.click(await openRadio("no sound."));
    expect(await screen.findByRole("button", { name: "sound: no sound." })).toBeTruthy();
    /* Choosing off inside the same burst window is coalesced too: the
       whole rapid sequence is one audible switch, never three. */
    const burstsAfterOff = (win.__soundLog ?? []).filter((entry) => entry.startsWith("sound."));
    expect(burstsAfterOff.length).toBe(1);
  });

  it("wrapper surface sounds respect the off setting, then sound once chosen on (W1/W2)", async () => {
    const user = userEvent.setup();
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
    /* Fresh mounts start off (D-18): opening the sound menu is silent. */
    const button = screen.getByRole("button", { name: "sound: no sound." });
    expect(button.textContent).toContain("sound off.");
    await user.click(button);
    expect((win.__soundLog ?? []).filter((entry) => entry.startsWith("menu."))).toEqual([]);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    const radio = [...document.querySelectorAll('[role="menuitemradio"]')].find(
      (el) => el.textContent?.trim() === "sound effects.",
    ) as HTMLElement;
    fireEvent.click(radio);
    expect(await screen.findByRole("button", { name: "sound: sound effects." })).toBeTruthy();
    expect((win.__soundLog ?? []).filter((entry) => entry.startsWith("sound."))).toEqual(["sound.on"]);
    /* The short header label follows the choice. */
    expect(screen.getByRole("button", { name: "sound: sound effects." }).textContent).toContain("sound.");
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

      act(() => captured?.setSetting("sounds"));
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
