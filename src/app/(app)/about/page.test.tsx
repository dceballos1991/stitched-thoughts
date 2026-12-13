import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AboutPage } from "@/features/about";
import { metadata } from "./page";

afterEach(() => cleanup());

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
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

describe("about page", () => {
  it("walks through every real idea in order, in lowercase sentences without exclamations", () => {
    render(<AboutPage />);
    expect(screen.getByRole("heading", { level: 1, name: "about stitched thoughts." })).toBeTruthy();
    const stops = [
      "one small piece at a time.",
      "opened by one hand, continued by many.",
      "a hundred words a day.",
      "sometimes a thread splits.",
      "when a thread is finished.",
      "a line and a word, every day.",
      "rest days, quietly.",
      "a mark in your own hand.",
      "a quiet page, just to write.",
      "that is most of it.",
    ];
    for (const title of stops) {
      expect(screen.getByRole("heading", { level: 2, name: title })).toBeTruthy();
    }
    // Binding copy rules: no exclamation marks anywhere on the page.
    expect(document.body.textContent).not.toContain("!");
    // Doors out: home to start, garden to wander.
    expect(screen.getByRole("link", { name: "start a thread." }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "visit the word garden." }).getAttribute("href")).toBe(
      "/garden",
    );
  });

  it("lifts the tapped stitch out of the thread", async () => {
    render(<AboutPage />);
    const user = userEvent.setup();
    // The second stitch stands lifted at rest.
    expect(screen.getByText(/anonymous · stitch 2 of 4/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /stitch 3 of 4, by milo finch/ }));
    expect(screen.getByText(/milo finch · stitch 3 of 4/)).toBeTruthy();
    expect(screen.queryByText(/anonymous · stitch 2 of 4/)).toBeNull();
  });

  it("carries its own canonical and social metadata", () => {
    expect(metadata.alternates?.canonical).toBe("/about");
    expect(metadata.openGraph?.url).toBe("/about");
    expect(metadata.description).toContain("how stitched thoughts works.");
  });
});
