import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import { ClaimLettersOffer } from "./claim-letters-offer";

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

function Harness() {
  const [value, setValue] = useState<EmailPreferences>({
    ...DEFAULT_EMAIL_PREFERENCES,
  });
  return (
    <>
      <ClaimLettersOffer value={value} onChange={setValue} />
      <output data-testid="claim-prefs">{JSON.stringify(value)}</output>
    </>
  );
}

function currentPrefs(): EmailPreferences {
  return JSON.parse(
    screen.getByTestId("claim-prefs").textContent ?? "{}",
  ) as EmailPreferences;
}

function radio(name: string): HTMLElement {
  return screen.getByRole("radio", { name });
}

describe("ClaimLettersOffer", () => {
  it("starts fully unticked: no stream, cadence, or window preselected", () => {
    render(<Harness />);
    expect(
      (
        screen.getByRole("checkbox", {
          name: "today's line letter.",
        }) as HTMLElement
      ).getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      screen
        .getByRole("checkbox", { name: "a thread you are in moved." })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.queryByRole("radio", { name: "morning" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "weekly" })).toBeNull();
    expect(currentPrefs()).toEqual(DEFAULT_EMAIL_PREFERENCES);
    expect(document.body.textContent).not.toContain("!");
  });

  it("ticking the line letter takes weekly with no window preselected", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("checkbox", { name: "today's line letter." }),
    );
    expect(currentPrefs().lineCadence).toBe("weekly");
    expect(currentPrefs().lineWindow).toBeNull();
    expect(radio("weekly").getAttribute("aria-checked")).toBe("true");
    expect(radio("daily").getAttribute("aria-checked")).toBe("false");
    expect(radio("morning").getAttribute("aria-checked")).toBe("false");
    expect(radio("evening").getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText(
        "choose morning or evening. until you do, no line letter saves.",
      ),
    ).toBeTruthy();
  });

  it("keeps the line and digest choices separate and independent", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("checkbox", { name: "today's line letter." }),
    );
    await user.click(radio("evening"));
    await user.click(
      screen.getByRole("checkbox", { name: "a thread you are in moved." }),
    );
    expect(currentPrefs()).toEqual({
      ...DEFAULT_EMAIL_PREFERENCES,
      lineCadence: "weekly",
      lineWindow: "evening",
      digest: true,
    });

    await user.click(
      screen.getByRole("checkbox", { name: "today's line letter." }),
    );
    expect(currentPrefs()).toEqual({
      ...DEFAULT_EMAIL_PREFERENCES,
      digest: true,
    });
  });
});
