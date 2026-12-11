import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState } from "@/domain/types";
import { Toaster } from "@/ui";
import { SignInDialog } from "./sign-in-dialog";

afterEach(() => {
  cleanup();
});

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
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
}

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
      takeRecords() {
        return [];
      }
    },
  );
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
});

function makeClient() {
  let state: ClientState = {
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
  };
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const client: StitchedClient = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async ({ penName }: { penName: string }) => {
      state = {
        ...state,
        me: {
          id: "me-1",
          penName,
          keptDates: [],
          wordsUsedToday: 0,
          lastSignature: null,
          following: [],
          keeps: [],
          blockedHands: [],
        },
      };
      notify();
    }),
    signOut: vi.fn(async () => {}),
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    addStitch: vi.fn(async () => {
      throw new Error("not used");
    }),
    knot: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
  };
  return client;
}

function renderDialog(client: StitchedClient, onOpenChange: (open: boolean) => void) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <SignInDialog open onOpenChange={onOpenChange} />
      </Toaster>
    </StitchedProvider>,
  );
}

function beginButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "begin", hidden: true }) as HTMLButtonElement;
}

function typePenName(value: string) {
  const input = screen.getByLabelText("Pen name");
  fireEvent.change(input, { target: { value } });
  return input;
}

describe("SignInDialog", () => {
  it("shows the quiet copy under the field", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    expect(
      await screen.findByText("This is how named stitches are signed. You can always write anonymously."),
    ).toBeTruthy();
  });

  it("rejects a pen name shorter than 3 characters", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("Pen name");
    typePenName("ab");
    expect(await screen.findByText("At least 3 characters.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("rejects a pen name longer than 20 characters", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("Pen name");
    typePenName("abcdefghijklmnopqrstu");
    expect(await screen.findByText("At most 20 characters.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("rejects characters outside letters, numbers, space, dot, underscore, and hyphen", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("Pen name");
    typePenName("bad!!");
    expect(
      await screen.findByText("Letters, numbers, space, dot, underscore, or hyphen only."),
    ).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("signs in with a valid pen name, closes, and welcomes the writer", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    const user = userEvent.setup();
    await screen.findByLabelText("Pen name");
    typePenName("late_ferry");
    expect(screen.queryByText("At least 3 characters.")).toBeNull();
    expect(beginButton().disabled).toBe(false);

    await user.click(beginButton());
    await waitFor(() => expect(client.signIn).toHaveBeenCalledWith({ penName: "late_ferry" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(await screen.findByText("Welcome, late_ferry.")).toBeTruthy();
  });

  it("uses a drawer on narrow screens", async () => {
    stubMatchMedia(true);
    renderDialog(makeClient(), () => {});
    expect(await screen.findByText("Choose a pen name")).toBeTruthy();
    expect(await screen.findByLabelText("Pen name")).toBeTruthy();
  });
});
