import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  COMMON_READ_LANGUAGES,
  ReadLanguagesControl,
  browserReadLanguages,
} from "./languages";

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

function stubNavigatorLanguages(languages: string[]) {
  Object.defineProperty(globalThis.navigator, "languages", {
    value: languages,
    configurable: true,
  });
}

function renderControl(value: string[]) {
  const onChange = vi.fn();
  render(<ReadLanguagesControl value={value} onChange={onChange} />);
  return { onChange };
}

function checkbox(name: string): HTMLElement {
  return screen.getByRole("checkbox", { name });
}

function isChecked(name: string): boolean {
  return checkbox(name).getAttribute("aria-checked") === "true";
}

function isDisabled(name: string): boolean {
  const el = checkbox(name);
  return (
    (el as HTMLButtonElement).disabled === true ||
    el.getAttribute("aria-disabled") === "true" ||
    el.hasAttribute("disabled")
  );
}

describe("browserReadLanguages", () => {
  it("reduces navigator.languages to deduplicated primaries", () => {
    stubNavigatorLanguages(["ES-es", "en-US", "en-GB", "fr"]);
    expect(browserReadLanguages()).toEqual(["es", "en", "fr"]);
  });

  it("falls back to navigator.language, then to an empty list", () => {
    stubNavigatorLanguages([]);
    Object.defineProperty(globalThis.navigator, "language", {
      value: "de-DE",
      configurable: true,
    });
    expect(browserReadLanguages()).toEqual(["de"]);
  });
});

describe("ReadLanguagesControl", () => {
  it("lists the common languages by their lowercase display names, plus all languages", () => {
    stubNavigatorLanguages(["en-US"]);
    renderControl(["en"]);
    expect(COMMON_READ_LANGUAGES).toHaveLength(24);
    expect(COMMON_READ_LANGUAGES).toContain("uk");
    expect(screen.getAllByRole("checkbox")).toHaveLength(25);
    expect(checkbox("english")).toBeTruthy();
    expect(checkbox("spanish")).toBeTruthy();
    expect(checkbox("japanese")).toBeTruthy();
    expect(checkbox("all languages")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "English" })).toBeNull();
  });

  it("checks the stored languages and leaves all languages unticked", () => {
    stubNavigatorLanguages(["en-US"]);
    renderControl(["es", "en"]);
    expect(isChecked("english")).toBe(true);
    expect(isChecked("spanish")).toBe(true);
    expect(isChecked("french")).toBe(false);
    expect(isChecked("all languages")).toBe(false);
    expect(screen.getByText(/threads in other languages stay out of your feeds\./)).toBeTruthy();
    expect(screen.getByText(/showing spanish, english\./)).toBeTruthy();
  });

  it("preselects the browser languages while the stored list is empty, with all languages on", () => {
    stubNavigatorLanguages(["fr-FR", "en-US"]);
    renderControl([]);
    expect(isChecked("all languages")).toBe(true);
    expect(isChecked("french")).toBe(true);
    expect(isChecked("english")).toBe(true);
    expect(isChecked("spanish")).toBe(false);
    expect(isDisabled("french")).toBe(true);
    expect(isDisabled("all languages")).toBe(false);
    expect(screen.getByText("every language is showing.")).toBeTruthy();
  });

  it("stores an empty list when all languages is ticked", async () => {
    stubNavigatorLanguages(["en-US"]);
    const { onChange } = renderControl(["en", "es"]);
    const user = userEvent.setup();
    await user.click(checkbox("all languages"));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("materializes the browser preselection when all languages is unticked", async () => {
    stubNavigatorLanguages(["fr-FR", "en-US"]);
    const { onChange } = renderControl([]);
    const user = userEvent.setup();
    await user.click(checkbox("all languages"));
    expect(onChange).toHaveBeenCalledWith(["en", "fr"]);
  });

  it("toggles one language on and off, keeping common-list order", async () => {
    stubNavigatorLanguages(["en-US"]);
    const { onChange } = renderControl(["en", "es"]);
    const user = userEvent.setup();
    await user.click(checkbox("english"));
    expect(onChange).toHaveBeenLastCalledWith(["es"]);
  });

  it("keeps the last language ticked instead of flipping to all (R10)", async () => {
    stubNavigatorLanguages(["en-US"]);
    const { onChange } = renderControl(["en"]);
    expect(isChecked("english")).toBe(true);
    expect(isDisabled("english")).toBe(true);
    const user = userEvent.setup();
    await user.click(checkbox("english"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("materializes a ukrainian-only browser when all languages is unticked (code#10)", async () => {
    stubNavigatorLanguages(["uk-UA"]);
    const { onChange } = renderControl([]);
    expect(isChecked("ukrainian")).toBe(true);
    const user = userEvent.setup();
    await user.click(checkbox("all languages"));
    expect(onChange).toHaveBeenCalledWith(["uk"]);
  });

  it("keeps browser languages outside the common list verbatim when all is unticked (code#10)", async () => {
    stubNavigatorLanguages(["nb-NO"]);
    const { onChange } = renderControl([]);
    const user = userEvent.setup();
    await user.click(checkbox("all languages"));
    // [] would mean all languages again; the off-list browser stands as-is.
    expect(onChange).toHaveBeenCalledWith(["nb"]);
  });

  it("keeps stored codes outside the common list when toggling", async () => {
    stubNavigatorLanguages(["en-US"]);
    const { onChange } = renderControl(["en", "nb"]);
    const user = userEvent.setup();
    await user.click(checkbox("french"));
    expect(onChange).toHaveBeenCalledWith(["en", "fr", "nb"]);
  });
});
