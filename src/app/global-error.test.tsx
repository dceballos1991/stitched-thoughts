import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import GlobalError from "./global-error";

// The global boundary (quality Q3): quiet copy and a way home, and
// the failure itself — message, digest, stitch text — never
// reaches the DOM.
describe("global-error boundary", () => {
  it("renders the quiet copy with a link home and leaks nothing", () => {
    const secret = "postgres://user:hunter2@db exploded";
    const { unmount } = render(<GlobalError error={new Error(secret)} />);
    expect(
      screen.getByRole("heading", { level: 1, name: "something went wrong." }),
    ).toBeTruthy();
    expect(screen.getByText("try again in a moment.")).toBeTruthy();
    const home = screen.getByRole("link", { name: "back to all threads" });
    expect(home.getAttribute("href")).toBe("/");
    expect(document.body.textContent).not.toContain("hunter2");
    expect(document.body.textContent).not.toContain("digest");
    // Unmount inside act so React flushes its scheduled work before
    // jsdom tears down (a load-dependent "window is not defined").
    act(() => unmount());
  });
});
