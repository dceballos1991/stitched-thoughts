import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import { countWords } from "@/domain/rules";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { NewThreadButton, StitchComposer } from "./index";

const nav = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }) }));

vi.mock("@/features/me", async () => {
  const React = await import("react");
  return {
    SignInDialog: ({ open }: { open: boolean; onOpenChange: (open: boolean) => void }) =>
      open
        ? React.createElement("div", { role: "dialog", "aria-label": "Sign in" }, "Sign in dialog")
        : null,
  };
});

const SEED = "harbour";
const NOW = "2026-12-11T09:00:00.000Z";
let mediaMatches = false;
const mediaQueries: string[] = [];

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
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom has no Popover API, which the sheet components present with. Show and hide by display instead.
  if (!("showPopover" in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "none";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "togglePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
        return true;
      },
    });
  }
  // jsdom has no Web Animations API, which the drawer sheet animates with.
  if (typeof Element.prototype.animate !== "function") {
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: () => {
        const animation = {
          currentTime: 0,
          startTime: 0,
          onfinish: null as null | (() => void),
          oncancel: null as null | (() => void),
          finished: Promise.resolve(),
          pause() {},
          play() {},
          cancel() {},
          finish() {},
          commitStyles() {},
        };
        queueMicrotask(() => {
          animation.onfinish?.();
        });
        return animation;
      },
    });
  }
  vi.stubGlobal("matchMedia", (query: string) => {
    mediaQueries.push(query);
    return {
      matches: mediaMatches,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    };
  });
});

beforeEach(() => {
  mediaMatches = false;
  mediaQueries.length = 0;
  nav.push.mockClear();
});

afterEach(() => {
  cleanup();
});

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "moth light",
    keptDates: [],
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeStitch(overrides: Partial<Stitch>): Stitch {
  return {
    id: "s-other",
    threadId: "t1",
    hand: "hand-other",
    signature: "named",
    penName: "heron",
    isMine: false,
    text: "the ferry was late again",
    createdAt: NOW,
    ...overrides,
  };
}

function myStitch(overrides: Partial<Stitch> = {}): Stitch {
  return makeStitch({
    id: "s-mine",
    hand: "hand-me",
    signature: "anonymous",
    penName: null,
    isMine: true,
    text: "we walked the harbour wall",
    ...overrides,
  });
}

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t1",
    form: "fragment",
    title: null,
    createdAt: NOW,
    knottedAt: null,
    stitches: [makeStitch({})],
    ...overrides,
  };
}

function makeState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [],
    notifications: [],
    seed: SEED,
    now: NOW,
    ...overrides,
  };
}

/** A tiny in-test fake client. It lives only in this file, never in src/sim. */
function makeFakeClient(initial: ClientState) {
  let state = initial;
  let seq = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const client: StitchedClient = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => state,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    openThread: vi.fn<StitchedClient["openThread"]>(async (input) => {
      seq += 1;
      const opening: Stitch = {
        id: `s-open-${seq}`,
        threadId: "t-new",
        hand: "hand-me",
        signature: input.signature,
        penName: input.signature === "named" ? (state.me?.penName ?? null) : null,
        isMine: true,
        text: input.text,
        createdAt: state.now,
      };
      const thread: Thread = {
        id: "t-new",
        form: input.form,
        title: input.title,
        createdAt: state.now,
        knottedAt: null,
        stitches: [opening],
      };
      state = { ...state, threads: [...state.threads, thread] };
      notify();
      return thread;
    }),
    addStitch: vi.fn<StitchedClient["addStitch"]>(async (input) => {
      seq += 1;
      const thread = state.threads.find((entry) => entry.id === input.threadId);
      const existing = thread?.stitches.find((stitch) => stitch.isMine);
      const stitch: Stitch = {
        id: `s-new-${seq}`,
        threadId: input.threadId,
        hand: existing?.hand ?? "hand-me",
        signature: input.signature,
        penName: input.signature === "named" ? (state.me?.penName ?? null) : null,
        isMine: true,
        text: input.text,
        createdAt: state.now,
      };
      if (thread !== undefined) {
        const updated: Thread = { ...thread, stitches: [...thread.stitches, stitch] };
        state = {
          ...state,
          threads: state.threads.map((entry) => (entry.id === thread.id ? updated : entry)),
          me:
            state.me === null
              ? null
              : { ...state.me, wordsUsedToday: state.me.wordsUsedToday + countWords(input.text) },
        };
        notify();
      }
      return stitch;
    }),
    knot: vi.fn<StitchedClient["knot"]>(async () => {}),
    toggleKeep: vi.fn<StitchedClient["toggleKeep"]>(async () => {}),
    toggleFollow: vi.fn<StitchedClient["toggleFollow"]>(async () => {}),
    block: vi.fn<StitchedClient["block"]>(async () => {}),
    report: vi.fn<StitchedClient["report"]>(async () => {}),
    markNotificationsRead: vi.fn<StitchedClient["markNotificationsRead"]>(async () => {}),
  };

  return { client, getState: () => state };
}

function renderWith(client: StitchedClient, ui: ReactNode) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>{ui}</Toaster>
    </StitchedProvider>,
  );
}

describe("StitchComposer blocked reasons", () => {
  it("signed-out shows the reason and a button that opens the sign-in dialog", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("Sign in to add a stitch.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread…")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
  });

  it("knotted shows its reason and no form", () => {
    const thread = makeThread({ knottedAt: "2026-12-11T10:00:00.000Z" });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("This thread is knotted.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread…")).toBeNull();
  });

  it("twice-in-row shows its reason and no form", () => {
    const thread = makeThread({ stitches: [makeStitch({}), myStitch()] });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("Your stitch is the latest. Wait for another hand.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread…")).toBeNull();
  });

  it("max-per-hand shows its reason and no form", () => {
    const thread = makeThread({
      stitches: [
        myStitch({ id: "s-mine-1" }),
        makeStitch({ id: "s-other-2", hand: "hand-two" }),
        myStitch({ id: "s-mine-2" }),
        makeStitch({ id: "s-other-3", hand: "hand-three" }),
      ],
    });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("You've added your two stitches here.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread…")).toBeNull();
  });

  it("no-words shows its reason and no form", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ wordsUsedToday: 100 }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("No words left today. Your spool refills at midnight.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread…")).toBeNull();
  });
});

describe("StitchComposer", () => {
  it("shows the seed hint and live counts", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText(`today's seed: ${SEED}`)).toBeTruthy();
    expect(screen.getByText("0 / 50")).toBeTruthy();
    expect(screen.getByText("100 left today")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread…"), "the tide turns");

    expect(screen.getByText("3 / 50")).toBeTruthy();
    expect(screen.getByText("97 left today")).toBeTruthy();
  });

  it("turns the stitch count to danger and disables publish over 50 words", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(
      screen.getByPlaceholderText("continue the thread…"),
      "word ".repeat(51).trim(),
    );

    expect(screen.getByText("51 / 50").className).toContain("text-danger");
    expect((screen.getByRole("button", { name: "add stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("turns the spool count to danger and disables publish over words left today", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ wordsUsedToday: 90 }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread…"), "one two three four five six seven eight nine ten eleven");

    expect(screen.getByText("-1 left today").className).toContain("text-danger");
    expect(screen.getByText("11 / 50").className).not.toContain("text-danger");
    expect((screen.getByRole("button", { name: "add stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables publish when empty", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect((screen.getByRole("button", { name: "add stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("publishes with the client, clears, and toasts Stitched.", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread…") as HTMLTextAreaElement;
    await user.type(box, "the tide turns ");
    await user.click(screen.getByRole("button", { name: "add stitch" }));

    expect(client.addStitch).toHaveBeenCalledWith({
      threadId: "t1",
      text: "the tide turns",
      signature: "anonymous",
    });
    expect(await screen.findByText("Stitched.")).toBeTruthy();
    expect(box.value).toBe("");
  });

  it("defaults to the last signature and sends the chosen one", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByRole("radio", { name: "moth light" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "anonymous" }).getAttribute("aria-checked")).toBe("false");

    await user.click(screen.getByRole("radio", { name: "anonymous" }));
    await user.type(screen.getByPlaceholderText("continue the thread…"), "quiet water");
    await user.click(screen.getByRole("button", { name: "add stitch" }));

    expect(client.addStitch).toHaveBeenCalledWith({
      threadId: "t1",
      text: "quiet water",
      signature: "anonymous",
    });
  });

  it("locks the signature to my earlier anonymous stitch in this thread", async () => {
    const user = userEvent.setup();
    const thread = makeThread({
      stitches: [
        myStitch({ id: "s-mine-1" }),
        makeStitch({ id: "s-other-2", hand: "hand-two" }),
      ],
    });
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText("signing as anonymous, like before")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread…"), "and then the harbour lights");
    await user.click(screen.getByRole("button", { name: "add stitch" }));

    expect(client.addStitch).toHaveBeenCalledWith({
      threadId: "t1",
      text: "and then the harbour lights",
      signature: "anonymous",
    });
  });

  it("locks the signature to my earlier named stitch in this thread", async () => {
    const user = userEvent.setup();
    const thread = makeThread({
      stitches: [
        myStitch({ id: "s-mine-1", signature: "named", penName: "moth light" }),
        makeStitch({ id: "s-other-2", hand: "hand-two" }),
      ],
    });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("signing as moth light, like before")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread…"), "the light held");
    await user.click(screen.getByRole("button", { name: "add stitch" }));

    expect(client.addStitch).toHaveBeenCalledWith({
      threadId: "t1",
      text: "the light held",
      signature: "named",
    });
  });

  it("toasts the knotted line with the hand count when the stitch fills the thread", async () => {
    const user = userEvent.setup();
    const stitches = Array.from({ length: 9 }, (_, index) =>
      makeStitch({ id: `s-${index + 1}`, hand: `hand-${index + 1}` }),
    );
    const thread = makeThread({ stitches });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread…"), "the last word lands");
    await user.click(screen.getByRole("button", { name: "add stitch" }));

    expect(await screen.findByText("Stitched. The thread is knotted — 10 hands.")).toBeTruthy();
  });

  it("toasts the client error message and keeps the draft", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(new Error("This thread was knotted by another hand."));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread…") as HTMLTextAreaElement;
    await user.type(box, "the tide turns");
    await user.click(screen.getByRole("button", { name: "add stitch" }));

    expect(await screen.findByText("This thread was knotted by another hand.")).toBeTruthy();
    expect(box.value).toBe("the tide turns");
  });
});

describe("NewThreadButton", () => {
  it("header variant is a small primary write button that opens the dialog sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    const trigger = screen.getByRole("button", { name: "write" });
    expect(trigger.className).toContain("bg-ink");
    expect(trigger.className).toContain("h-8");

    await user.click(trigger);

    expect(await screen.findByPlaceholderText("title (optional, up to 6 words)")).toBeTruthy();
    expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
    expect(screen.getByRole("radio", { name: "fragment" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "anonymous" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(`today's seed: ${SEED}`)).toBeTruthy();
    expect(mediaQueries).toContain("(pointer: coarse), (max-width: 639px)");
  });

  it("inline variant is a quiet Start a thread. link", () => {
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="inline" />);

    const trigger = screen.getByRole("button", { name: "Start a thread." });
    expect(trigger.className).toContain("underline-offset-4");
  });

  it("signed out opens the sign-in dialog instead of the sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));

    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
    expect(screen.queryByPlaceholderText("title (optional, up to 6 words)")).toBeNull();
  });

  it("opens a thread with form, title, text, and signature, then navigates and toasts", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));
    await user.click(await screen.findByRole("radio", { name: "poem" }));
    await user.type(screen.getByPlaceholderText("title (optional, up to 6 words)"), "last train north");
    await user.type(screen.getByPlaceholderText("begin the thread…"), "the signal failed north of the river");
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith({
      form: "poem",
      title: "last train north",
      text: "the signal failed north of the river",
      signature: "named",
    });
    expect(await screen.findByText("Thread opened. Others can stitch to it now.")).toBeTruthy();
    expect(nav.push).toHaveBeenCalledWith("/t/t-new");
  });

  it("sends a null title and the fragment default when neither is chosen", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="inline" />);

    await user.click(screen.getByRole("button", { name: "Start a thread." }));
    await user.type(await screen.findByPlaceholderText("begin the thread…"), "a short opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith({
      form: "fragment",
      title: null,
      text: "a short opening",
      signature: "anonymous",
    });
  });

  it("disables open thread over the stitch limit and over the title limit", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));
    const box = await screen.findByPlaceholderText("begin the thread…");
    await user.type(box, "word ".repeat(51).trim());
    expect(screen.getByText("51 / 50").className).toContain("text-danger");
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables open thread when the title passes six words", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));
    await user.type(screen.getByPlaceholderText("title (optional, up to 6 words)"), "one two three four five six seven");
    await user.type(screen.getByPlaceholderText("begin the thread…"), "some opening words");

    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the draft for the session after closing and reopening", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));
    await user.type(await screen.findByPlaceholderText("title (optional, up to 6 words)"), "kept title");
    await user.type(screen.getByPlaceholderText("begin the thread…"), "words I am not done with");
    await user.click(screen.getByRole("button", { name: "close" }));

    await user.click(screen.getByRole("button", { name: "write" }));

    const titleInput = (await screen.findByPlaceholderText("title (optional, up to 6 words)")) as HTMLInputElement;
    const box = screen.getByPlaceholderText("begin the thread…") as HTMLTextAreaElement;
    expect(titleInput.value).toBe("kept title");
    expect(box.value).toBe("words I am not done with");
  });

  it("keeps the draft after Escape closes the sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));
    await user.type(await screen.findByPlaceholderText("begin the thread…"), "draft held by escape");
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "write" }));

    const box = (await screen.findByPlaceholderText("begin the thread…")) as HTMLTextAreaElement;
    expect(box.value).toBe("draft held by escape");
  });

  it("toasts the client error and keeps the sheet open", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    vi.mocked(client.openThread).mockRejectedValueOnce(new Error("No words left today."));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));
    await user.type(await screen.findByPlaceholderText("begin the thread…"), "an opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(await screen.findByText("No words left today.")).toBeTruthy();
    expect(screen.getByPlaceholderText("begin the thread…")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("uses the drawer sheet on narrow or coarse pointers", async () => {
    mediaMatches = true;
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "write" }));

    expect(await screen.findByPlaceholderText("title (optional, up to 6 words)")).toBeTruthy();
    expect(document.querySelector('[data-slot="drawer-content"]')).not.toBeNull();
    expect(mediaQueries).toContain("(pointer: coarse), (max-width: 639px)");
  });
});
