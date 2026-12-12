import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Toaster, useToast } from "./toast";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
});

function FireToast() {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast("stitched.")}>
      fire
    </button>
  );
}

describe("Toaster placement (a11y#24)", () => {
  it("anchors at the top so a toast never covers the composer or the hand-mark offer", async () => {
    const user = userEvent.setup();
    render(
      <Toaster>
        <FireToast />
      </Toaster>,
    );

    await user.click(screen.getByRole("button", { name: "fire" }));
    expect(await screen.findByText("stitched.")).toBeTruthy();

    const fixed = [...document.querySelectorAll<HTMLElement>("*")].filter(
      (el) => typeof el.className === "string" && el.className.includes("fixed"),
    );
    expect(fixed.some((el) => el.className.includes("top-4"))).toBe(true);
    expect(fixed.some((el) => el.className.includes("bottom-4"))).toBe(false);
  });
});
