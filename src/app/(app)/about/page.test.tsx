import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import AboutPage, { metadata } from "./page";

afterEach(() => cleanup());

describe("about page (specimen book)", () => {
  it("names the pieces, one plate per idea", () => {
    render(<AboutPage />);
    expect(screen.getByRole("heading", { level: 1, name: "about stitched thoughts." })).toBeTruthy();
    for (const heading of [
      "the spool.",
      "the stitch.",
      "the thread.",
      "the strand.",
      "the reveal.",
      "the name.",
      "kept days.",
      "the seed.",
      "the keep.",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    }
    // The binding figures appear in words, never as decoration only.
    expect(screen.getByText(/one hundred words a day/)).toBeTruthy();
    expect(screen.getByText(/one to fifty words/)).toBeTruthy();
    expect(screen.getByText(/eight stitches, or five hundred words/)).toBeTruthy();
    expect(screen.getByText(/at most three strands/)).toBeTruthy();
    expect(screen.getByText(/never linked to a name/)).toBeTruthy();
    expect(screen.getByText(/two quiet freezes a month/)).toBeTruthy();
    expect(screen.getByText(/the only public reply is a stitch/)).toBeTruthy();
  });

  it("carries no exclamation marks and exactly one seal", () => {
    const { container } = render(<AboutPage />);
    expect(container.textContent).not.toContain("!");
    expect(container.querySelectorAll(".bg-seal")).toHaveLength(1);
    expect(container.querySelectorAll("[data-specimen]")).toHaveLength(9);
  });

  it("links the house pages and the garden from its colophon", () => {
    render(<AboutPage />);
    expect(screen.getByRole("link", { name: "privacy." }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: "safety." }).getAttribute("href")).toBe("/safety");
    expect(screen.getByRole("link", { name: "terms." }).getAttribute("href")).toBe("/terms");
    expect(screen.getByRole("link", { name: "word garden" }).getAttribute("href")).toBe("/garden");
    expect(screen.getByRole("link", { name: "to the threads." }).getAttribute("href")).toBe("/");
  });

  it("publishes about metadata with a canonical and OG url", () => {
    expect(metadata.title).toBe("about");
    expect(metadata.alternates?.canonical).toBe("/about");
    expect(metadata.openGraph?.url).toBe("/about");
    expect(String(metadata.description)).toContain("stitched together");
  });

  it("offers anchor links to every plate", () => {
    render(<AboutPage />);
    for (const id of ["spool", "stitch", "thread", "strand", "reveal", "name", "kept-days", "seed", "keep"]) {
      expect(document.getElementById(id)).toBeTruthy();
    }
    expect(screen.getByRole("navigation", { name: "on this page" })).toBeTruthy();
  });
});
