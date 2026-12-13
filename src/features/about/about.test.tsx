import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AboutLetter } from "./about-letter";
import { metadata } from "@/app/(app)/about/page";

afterEach(() => {
  cleanup();
});

beforeAll(() => {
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
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
});

describe("AboutLetter (direction A)", () => {
  it("states the house rules accurately, in the makers' letter voice", () => {
    const { container } = render(<AboutLetter />);

    expect(screen.getByRole("heading", { level: 1, name: "about stitched thoughts." })).toBeTruthy();
    expect(screen.getByText(/a hundred words a day, renewed at midnight/)).toBeTruthy();
    expect(screen.getAllByText(/up to fifty words/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/eight stitches, or five hundred words/)).toBeTruthy();
    expect(screen.getByText(/no stitch can be edited or taken back/)).toBeTruthy();
    expect(screen.getByText(/anonymous is forever/)).toBeTruthy();
    expect(screen.getByText(/reading is always free/)).toBeTruthy();
    expect(screen.getByText(/a missed day is never named a failure/)).toBeTruthy();
    expect(screen.getByText(/word garden/)).toBeTruthy();

    /* House copy rules: lowercase, terminal periods, no exclamation. */
    expect(container.textContent).not.toContain("!");
    expect(screen.queryByText(/Streak|streaks to win/)).toBeNull();
  });

  it("ends with one invitation home and a quiet colophon", () => {
    render(<AboutLetter />);

    const start = screen.getByRole("link", { name: "start a thread" });
    expect(start.getAttribute("href")).toBe("/");

    expect(screen.getByRole("link", { name: "privacy." }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: "safety." }).getAttribute("href")).toBe("/safety");
    expect(screen.getByRole("link", { name: "terms." }).getAttribute("href")).toBe("/terms");
    expect(screen.getByText("about.", { selector: "span" })).toBeTruthy();
  });
});

describe("/about metadata", () => {
  it("carries title, description, canonical and social fields", () => {
    expect(metadata.title).toBe("about");
    expect(metadata.description).toContain("why stitched thoughts exists");
    expect(metadata.alternates?.canonical).toBe("/about");
    expect(metadata.openGraph).toMatchObject({ url: "/about", siteName: "stitched thoughts" });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
  });
});
