import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./dialog";
import { Toaster, useToast } from "./toast";

function stubMatchMedia(wide: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: wide && query === "(min-width: 64.0625rem)",
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
}

beforeEach(() => {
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
  vi.unstubAllGlobals();
});

function FireToast() {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast("stitched.")}>
      fire
    </button>
  );
}

function region(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-slot="toast-region"]');
  if (!el) {
    throw new Error("toast region not found");
  }
  return el;
}

async function fire(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole("button", { name: "fire" }));
  expect(await screen.findByText("stitched.")).toBeTruthy();
}

describe("Toaster placement (flows#3)", () => {
  it("below wide: bottom-centre, clear of the header and the spool (UXME-29)", async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    render(
      <Toaster>
        <FireToast />
      </Toaster>,
    );
    await fire(user);
    expect(region().className).toContain("bottom-4");
    expect(region().className).toContain("left-1/2");
    expect(region().className).toContain("max-w-80");
    expect(region().className).toContain("w-max");
    expect(region().className).not.toContain("top-16");
    expect(region().getAttribute("data-side")).toBe("bottom");
  });

  it("at wide: bottom-right, outside the centred column", async () => {
    stubMatchMedia(true);
    const user = userEvent.setup();
    render(
      <Toaster>
        <FireToast />
      </Toaster>,
    );
    await fire(user);
    expect(region().className).toContain("bottom-4");
    expect(region().className).toContain("right-4");
    expect(region().className).toContain("max-w-80");
    expect(region().className).toContain("w-max");
    expect(region().className).not.toContain("-translate-x-1/2");
    expect(region().getAttribute("data-side")).toBe("bottom");
  });

  it("while a dialog is open (below wide): stays bottom-centre above the scrim, title clear", async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <FireToast />
          <button type="button" onClick={() => setOpen(true)}>
            open sheet
          </button>
          <Dialog open={open} onOpenChange={(next) => setOpen(next)}>
            <DialogContent>
              <DialogTitle>share this thread.</DialogTitle>
              <DialogClose>close sheet</DialogClose>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    render(
      <Toaster>
        <Harness />
      </Toaster>,
    );
    await fire(user);
    expect(region().className).toContain("bottom-4");
    expect(region().className).not.toContain("top-16");

    await user.click(screen.getByRole("button", { name: "open sheet" }));
    expect(await screen.findByText("share this thread.")).toBeTruthy();
    await waitFor(() => expect(region().className).toContain("bottom-4"));
    expect(region().className).not.toContain("top-16");
    expect(region().getAttribute("data-side")).toBe("bottom");
    expect(screen.getByText("stitched.")).toBeTruthy();

    /* Closing the sheet keeps the same bottom placement (UXME-29):
       geometry no longer swings between top and bottom. */
    await user.keyboard("{Escape}");
    await waitFor(() => expect(region().className).toContain("bottom-4"));
    expect(region().className).not.toContain("top-16");
    expect(region().getAttribute("data-side")).toBe("bottom");
  });

  it("an explicit side keeps the old centred placement", async () => {
    stubMatchMedia(true);
    const user = userEvent.setup();
    render(
      <Toaster side="bottom">
        <FireToast />
      </Toaster>,
    );
    await fire(user);
    expect(region().className).toContain("bottom-4");
    expect(region().className).toContain("left-1/2");
    expect(region().className).toContain("-translate-x-1/2");
  });
});
