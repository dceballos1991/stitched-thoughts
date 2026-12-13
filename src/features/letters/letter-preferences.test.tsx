import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedError } from "@/data/errors";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import { ToastProvider } from "@/ui";
import { LetterPreferences } from "./letter-preferences";
import { pauseForAMonth } from "./prefs";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  }));
});

function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
  return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
}

async function renderCentre(
  stored: EmailPreferences,
  save: (p: EmailPreferences) => Promise<void> = vi.fn(async () => undefined),
) {
  render(
    <ToastProvider>
      <LetterPreferences load={async () => ({ ...stored })} save={save} />
    </ToastProvider>,
  );
  // The load resolves into the loaded form.
  await screen.findByRole("button", { name: "save letters" });
  return { save };
}

function radio(name: string): HTMLElement {
  return screen.getByRole("radio", { name });
}

function checkbox(name: string): HTMLElement {
  return screen.getByRole("checkbox", { name });
}

function isChecked(el: HTMLElement): boolean {
  return el.getAttribute("aria-checked") === "true";
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "save letters" }) as HTMLButtonElement;
}

describe("LetterPreferences", () => {
  it("renders the all-off defaults unticked, with no window offered", async () => {
    await renderCentre(prefs());
    expect(isChecked(checkbox("today's line letter."))).toBe(false);
    expect(isChecked(checkbox("a thread you are in moved."))).toBe(false);
    expect(isChecked(checkbox("you were invited to add a stitch."))).toBe(false);
    expect(isChecked(checkbox("your month, bound."))).toBe(false);
    expect(isChecked(checkbox("product notes."))).toBe(false);
    expect(isChecked(radio("off"))).toBe(true);
    expect(isChecked(radio("weekly"))).toBe(false);
    expect(isChecked(radio("daily"))).toBe(false);
    expect(screen.queryByRole("radio", { name: "morning" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "evening" })).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(document.body.textContent).not.toContain("!");
  });

  it("reflects a weekly letter ticked at signup, window still to choose", async () => {
    // G1 amended 2026-12-12: the claim recorded weekly with no
    // window; /me shows it ticked and asks for the window.
    await renderCentre(prefs({ lineCadence: "weekly" }));
    expect(isChecked(checkbox("today's line letter."))).toBe(true);
    expect(isChecked(radio("weekly"))).toBe(true);
    expect(isChecked(radio("daily"))).toBe(false);
    expect(isChecked(radio("morning"))).toBe(false);
    expect(isChecked(radio("evening"))).toBe(false);
    expect(
      screen.getByText("choose morning or evening to save the line letter."),
    ).toBeTruthy();
  });

  it("ticking the line letter takes weekly and demands a chosen window before saving", async () => {
    const { save } = await renderCentre(prefs());
    const user = userEvent.setup();
    await user.click(checkbox("today's line letter."));
    expect(isChecked(radio("weekly"))).toBe(true);
    expect(isChecked(radio("morning"))).toBe(false);
    expect(isChecked(radio("evening"))).toBe(false);
    expect(
      screen.getByText("choose morning or evening to save the line letter."),
    ).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    await user.click(radio("morning"));
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());
    expect(save).toHaveBeenCalledWith(
      prefs({ lineCadence: "weekly", lineWindow: "morning" }),
    );
    expect(await screen.findByText("your letters are saved.")).toBeTruthy();
    // Saved state settles: nothing left dirty.
    expect(saveButton().disabled).toBe(true);
  });

  it("renders stored choices and saves a withdrawal", async () => {
    const { save } = await renderCentre(
      prefs({
        lineCadence: "daily",
        lineWindow: "evening",
        digest: true,
        boundMonth: true,
      }),
    );
    expect(isChecked(radio("daily"))).toBe(true);
    expect(isChecked(radio("evening"))).toBe(true);
    expect(isChecked(checkbox("a thread you are in moved."))).toBe(true);
    expect(isChecked(checkbox("your month, bound."))).toBe(true);

    const user = userEvent.setup();
    await user.click(checkbox("a thread you are in moved."));
    await user.click(saveButton());
    expect(save).toHaveBeenCalledWith(
      prefs({
        lineCadence: "daily",
        lineWindow: "evening",
        digest: false,
        boundMonth: true,
      }),
    );
  });

  it("pauses for a month without withdrawing, and resumes", async () => {
    const { save } = await renderCentre(prefs({ digest: true }));
    const expected = pauseForAMonth(new Date());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "pause for a month" }));
    expect(
      screen.getByText(
        `letters are paused until ${expected}. pausing is not withdrawing consent — your ticks stay as they are.`,
      ),
    ).toBeTruthy();
    await user.click(saveButton());
    expect(save).toHaveBeenCalledWith(
      prefs({ digest: true, pausedUntil: expected }),
    );

    await user.click(screen.getByRole("button", { name: "resume letters" }));
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());
    expect(save).toHaveBeenLastCalledWith(
      prefs({ digest: true, pausedUntil: null }),
    );
  });

  it("says to sign in again when the save is refused", async () => {
    await renderCentre(prefs(), async () => {
      throw new StitchedError("not-allowed");
    });
    const user = userEvent.setup();
    await user.click(checkbox("product notes."));
    await user.click(saveButton());
    expect(
      await screen.findByText("sign in again to save your letters."),
    ).toBeTruthy();
  });
});
