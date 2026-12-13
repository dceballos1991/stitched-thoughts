import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SignupLetters } from "@/domain/types";
import { ClaimLettersOffer } from "./claim-letters-offer";
import { SIGNUP_DEFAULT_LETTERS } from "./prefs";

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
  const [value, setValue] = useState<SignupLetters>({ ...SIGNUP_DEFAULT_LETTERS });
  return (
    <>
      <ClaimLettersOffer value={value} onChange={setValue} />
      <output data-testid="claim-letters">{JSON.stringify(value)}</output>
    </>
  );
}

function currentLetters(): SignupLetters {
  return JSON.parse(
    screen.getByTestId("claim-letters").textContent ?? "{}",
  ) as SignupLetters;
}

function box(name: string): HTMLElement {
  return screen.getByRole("checkbox", { name });
}

function isChecked(name: string): boolean {
  return box(name).getAttribute("aria-checked") === "true";
}

describe("ClaimLettersOffer (G1 amended 2026-12-12)", () => {
  it("opens with weekly pre-checked and daily unticked, link-free", () => {
    render(<Harness />);
    expect(isChecked("a weekly letter.")).toBe(true);
    expect(isChecked("a daily line.")).toBe(false);
    expect(currentLetters()).toEqual({ weekly: true, daily: false });
    expect(
      screen.getByText("words from the desk. change anytime on your page."),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(document.body.textContent).not.toContain("!");
  });

  it("unticking weekly alone leaves both boxes off", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(box("a weekly letter."));
    expect(currentLetters()).toEqual({ weekly: false, daily: false });
    expect(isChecked("a weekly letter.")).toBe(false);
    expect(isChecked("a daily line.")).toBe(false);
  });

  it("ticking daily keeps weekly ticked; unticking daily keeps weekly", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(box("a daily line."));
    expect(currentLetters()).toEqual({ weekly: true, daily: true });
    await user.click(box("a daily line."));
    expect(currentLetters()).toEqual({ weekly: true, daily: false });
  });

  it("unticking weekly while daily is on unticks both", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(box("a daily line."));
    expect(currentLetters()).toEqual({ weekly: true, daily: true });
    await user.click(box("a weekly letter."));
    expect(currentLetters()).toEqual({ weekly: false, daily: false });
  });
});
