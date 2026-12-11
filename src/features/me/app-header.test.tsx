import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState, Me, Notification, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { AppHeader } from "./index";

afterEach(() => {
  cleanup();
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

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    keptDates: [],
    wordsUsedToday: 23,
    lastSignature: null,
    following: [],
    keeps: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t1",
    form: "story",
    title: "Harbour lights",
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    stitches: [
      {
        id: "s1",
        threadId: "t1",
        hand: "h1",
        signature: "named",
        penName: "late_ferry",
        isMine: true,
        text: "The ferry was late again.",
        createdAt: "2026-12-10T09:00:00",
      },
    ],
    ...overrides,
  };
}

function makeClient(initial: ClientState) {
  let state = initial;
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
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {
      state = { ...state, me: null };
      notify();
    }),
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
    markNotificationsRead: vi.fn(async () => {
      state = {
        ...state,
        notifications: state.notifications.map((notification) => ({ ...notification, read: true })),
      };
      notify();
    }),
  };
  return client;
}

function renderHeader(client: StitchedClient) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <AppHeader />
      </Toaster>
    </StitchedProvider>,
  );
}

function baseState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [makeThread()],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    ...overrides,
  };
}

describe("AppHeader words left", () => {
  it("shows the words left today for a signed-in user", () => {
    renderHeader(makeClient(baseState()));
    expect(screen.getByText("77 words left")).toBeTruthy();
    expect(screen.getByText("77 left")).toBeTruthy();
    expect(screen.getByText("Stitched Thoughts")).toBeTruthy();
  });

  it("uses the singular for one word left", () => {
    renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 99 }) })));
    expect(screen.getAllByText("1 word left").length).toBeGreaterThan(0);
    expect(screen.queryByText("1 words left")).toBeNull();
  });

  it("says no words left when the spool is spent", () => {
    renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 100 }) })));
    expect(screen.getAllByText("no words left").length).toBeGreaterThan(0);
  });
});

describe("AppHeader notifications", () => {
  const unread: Notification = {
    id: "n1",
    kind: "stitched",
    threadId: "t1",
    penName: "late_ferry",
    createdAt: "2026-12-11T10:00:00",
    read: false,
  };

  it("shows the seal dot only while a notification is unread", async () => {
    const client = makeClient(baseState({ notifications: [unread] }));
    const { container } = renderHeader(client);
    const dot = container.querySelector(".bg-seal");
    expect(dot).toBeTruthy();
    expect(dot?.className).toContain("size-1.5");
    expect(dot?.className).toContain("rounded-full");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "notifications" }));
    await waitFor(() => expect(container.querySelector(".bg-seal")).toBeNull());
  });

  it("marks all notifications read when the popover opens and links each entry", async () => {
    const client = makeClient(baseState({ notifications: [unread] }));
    renderHeader(client);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "notifications" }));

    expect(client.markNotificationsRead).toHaveBeenCalledTimes(1);
    const label = await screen.findByText("late_ferry added a stitch to Harbour lights");
    expect(label.closest("a")?.getAttribute("href")).toBe("/t/t1");
  });

  it("names an anonymous stitcher as someone", async () => {
    const anonymous: Notification = { ...unread, id: "n2", penName: null };
    renderHeader(makeClient(baseState({ notifications: [anonymous] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "notifications" }));
    expect(await screen.findByText("someone added a stitch to Harbour lights")).toBeTruthy();
  });

  it("reports a knotted thread with its hands", async () => {
    const knottedThread = makeThread({
      id: "t2",
      title: "Night train",
      knottedAt: "2026-12-11T08:00:00",
      stitches: [
        { id: "s1", threadId: "t2", hand: "h1", signature: "named", penName: "moth", isMine: false, text: "We left at dawn.", createdAt: "2026-12-10T09:00:00" },
        { id: "s2", threadId: "t2", hand: "h2", signature: "anonymous", penName: null, isMine: false, text: "The platform was empty.", createdAt: "2026-12-10T10:00:00" },
        { id: "s3", threadId: "t2", hand: "h1", signature: "named", penName: "moth", isMine: false, text: "Then the whistle came.", createdAt: "2026-12-10T11:00:00" },
      ],
    });
    const knotted: Notification = {
      id: "n3",
      kind: "knotted",
      threadId: "t2",
      penName: null,
      createdAt: "2026-12-11T08:00:00",
      read: true,
    };
    renderHeader(makeClient(baseState({ threads: [makeThread(), knottedThread], notifications: [knotted] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "notifications" }));
    const label = await screen.findByText("Night train was knotted. 2 hands.");
    expect(label.closest("a")?.getAttribute("href")).toBe("/t/t2");
  });

  it("lists notifications newest first, capped at 20, with a short untitled label", async () => {
    const untitled = makeThread({
      id: "t9",
      title: null,
      stitches: [
        {
          id: "s9",
          threadId: "t9",
          hand: "h9",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "one two three four five six seven eight nine ten",
          createdAt: "2026-12-10T09:00:00",
        },
      ],
    });
    const many: Notification[] = Array.from({ length: 25 }, (_, index) => ({
      id: `n${index}`,
      kind: "stitched",
      threadId: index === 24 ? "t9" : "t1",
      penName: index === 24 ? null : "moth",
      createdAt: `2026-12-11T10:${String(index).padStart(2, "0")}:00`,
      read: true,
    }));
    renderHeader(makeClient(baseState({ threads: [makeThread(), untitled], notifications: many })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "notifications" }));

    expect(await screen.findByText("someone added a stitch to one two three four five…")).toBeTruthy();
    const items = document.querySelectorAll("li");
    expect(items.length).toBe(20);
    expect(items[0]?.textContent).toBe("someone added a stitch to one two three four five…");
  });

  it("shows nothing yet when there are no notifications", async () => {
    renderHeader(makeClient(baseState()));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "notifications" }));
    expect(await screen.findByText("Nothing yet.")).toBeTruthy();
  });
});

describe("AppHeader account", () => {
  it("links your page and signs out from the pen name menu", async () => {
    const client = makeClient(baseState());
    renderHeader(client);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "late_ferry" }));

    const yourPage = await screen.findByText("your page");
    expect(yourPage.closest("a")?.getAttribute("href")).toBe("/me");

    await user.click(screen.getByText("sign out"));
    expect(client.signOut).toHaveBeenCalledTimes(1);
  });

  it("offers sign in when signed out and opens the dialog", async () => {
    renderHeader(makeClient(baseState({ me: null })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("Choose a pen name")).toBeTruthy();
  });
});
