import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState } from "@/domain/types";
import { SoundProvider, Toaster } from "@/ui";
import RootNotFound from "./not-found";
import RootError from "./error";
import ThreadNotFound from "./(app)/t/[id]/not-found";
import WriterNotFound from "./(app)/w/[penName]/not-found";
import TagNotFound from "./(app)/tag/[tag]/not-found";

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

function signedOutState(): ClientState {
  return {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "",
    now: "2026-12-11T12:00:00",
    readLanguages: [],
  };
}

// The root boundaries render the app header (F-06), so they mount
// inside the same providers the root layout gives them in the app.
function renderRoot(node: ReactNode) {
  const client = makeFakeStitchedClient(signedOutState());
  return render(
    <StitchedProvider client={client}>
      <SoundProvider>
        <Toaster>{node}</Toaster>
      </SoundProvider>
    </StitchedProvider>,
  );
}

// SEO-A branded error surfaces (S9, Q3 headings): each not-found
// page carries exactly one h1 with quiet lowercase copy, and the
// root error boundary leaks no error, digest or stitch text.
describe("branded 404 pages", () => {
  it("root not-found has one h1, the app header, and a way home", () => {
    renderRoot(<RootNotFound />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("this isn't here.");
    expect(screen.getByRole("link", { name: "Stitched Thoughts" }).getAttribute("href")).toBe("/");
    const home = screen.getByRole("link", { name: "back to all threads" });
    expect(home.getAttribute("href")).toBe("/");
    /* btn-redo role 5 (meta): the recovery link is muted and unruled
       at rest — the rule arrives on hover (tx-action), press or
       keyboard focus only. The back arrow is the one glyph exception. */
    expect(home.querySelector('[data-glyph="arrow-left"]')).toBeTruthy();
    expect(home.className.split(" ")).not.toContain("underline");
    expect(home.className.split(" ")).toContain("tx-action");
    expect(home.className.split(" ")).toContain("text-ink-soft");
  });

  it("thread not-found has one h1", () => {
    render(<ThreadNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "this thread isn't here.",
    );
  });

  it("writer not-found has one h1", () => {
    render(<WriterNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "this pen name isn't here.",
    );
  });

  it("tag not-found has one h1", () => {
    render(<TagNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "this tag isn't here.",
    );
  });
});

describe("root error boundary", () => {
  it("shows quiet copy with one h1 and no leaked error detail", () => {
    renderRoot(<RootError error={new Error("secret digest detail")} reset={() => undefined} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "something went wrong.",
    );
    expect(screen.getByText("try again in a moment.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret digest detail");
    expect(document.body.textContent).not.toContain("digest");
  });

  it("wires reset as a retry in place (F-07)", async () => {
    const reset = vi.fn();
    renderRoot(<RootError error={new Error("boom")} reset={reset} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "try again in a moment." }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
