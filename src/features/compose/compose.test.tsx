import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import { StitchedProvider } from "@/data/provider";
import { countWords } from "@/domain/rules";
import type { ClientState, Draft, Me, Stitch, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { NewThreadButton, NewThreadPrompt, StitchComposer } from "./index";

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
    seed: null,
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
        seed: input.useSeed ? state.seed : null,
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
    invite: vi.fn<StitchedClient["invite"]>(async () => {}),
    toggleKeep: vi.fn<StitchedClient["toggleKeep"]>(async () => {}),
    toggleFollow: vi.fn<StitchedClient["toggleFollow"]>(async () => {}),
    block: vi.fn<StitchedClient["block"]>(async () => {}),
    report: vi.fn<StitchedClient["report"]>(async () => {}),
    markNotificationsRead: vi.fn<StitchedClient["markNotificationsRead"]>(async () => {}),
    setHandMark: vi.fn<StitchedClient["setHandMark"]>(async () => {}),
    saveDraft: vi.fn<NonNullable<StitchedClient["saveDraft"]>>(async (draft) => {
      const keyOf = (entry: Draft) =>
        entry.kind === "stitch" ? `stitch:${entry.threadId}` : "new-thread";
      const empty =
        draft.text.trim() === "" &&
        draft.signature === null &&
        (draft.kind === "stitch" || (draft.title.trim() === "" && draft.form === "fragment"));
      const rest = (state.drafts ?? []).filter((entry) => keyOf(entry) !== keyOf(draft));
      state = { ...state, drafts: empty ? rest : [...rest, draft] };
      notify();
    }),
    discardDraft: vi.fn<NonNullable<StitchedClient["discardDraft"]>>(async (key) => {
      const matches = (entry: NonNullable<ClientState["drafts"]>[number]) =>
        key.kind === "new-thread"
          ? entry.kind === "new-thread"
          : entry.kind === "stitch" && entry.threadId === key.threadId;
      state = { ...state, drafts: (state.drafts ?? []).filter((entry) => !matches(entry)) };
      notify();
    }),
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

/** Let the insert-seed frame callback restore focus and selection. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Expand the words-first summary line to reach form, title and signing. */
async function expandSheet(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole("button", { name: /— change\.$/ }));
}

describe("StitchComposer blocked reasons", () => {
  it("signed-out shows the reason and a button that opens the sign-in dialog", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("sign in to add a stitch.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();

    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
  });

  it("knotted shows its reason and no form", () => {
    const thread = makeThread({ knottedAt: "2026-12-11T10:00:00.000Z" });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("this thread is knotted.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
  });

  it("twice-in-row shows its reason and no form", () => {
    const thread = makeThread({ stitches: [makeStitch({}), myStitch()] });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("you wrote last — wait for another hand.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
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

    expect(screen.getByText("your two stitches are in.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
  });

  it("no-words shows its reason and no form", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ wordsUsedToday: 100 }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("no words left today — back tomorrow.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
  });
});

describe("StitchComposer", () => {
  it("shows the seed hint and live counts", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("today's seed:")).toBeTruthy();
    expect(screen.getByText(SEED)).toBeTruthy();
    expect(screen.getByText("0 / 50 words")).toBeTruthy();
    expect(screen.getByText("100 words left today")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns");

    expect(screen.getByText("3 / 50 words")).toBeTruthy();
    expect(screen.getByText("97 words left today")).toBeTruthy();
  });

  it("use seed inserts the word at the cursor in the stitch composer, deleting nothing", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "the wall");
    box.setSelectionRange(4, 4);

    await user.click(screen.getByRole("button", { name: "use seed" }));
    await nextFrame();
    expect(box.value).toBe(`the ${SEED} wall`);
    expect(screen.getByText("3 / 50 words")).toBeTruthy();

    /* A second press inserts again; the word is never removed for you. */
    await user.click(screen.getByRole("button", { name: "use seed" }));
    await nextFrame();
    expect(box.value).toBe(`the ${SEED} ${SEED} wall`);
  });

  it("marks the next stitch with a hollow paper-filled knot ring", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const knot = document.querySelector('[data-composer-knot] svg[data-knot-mark="next"]');
    expect(knot).toBeTruthy();
    expect(knot?.querySelector("circle.fill-paper")).toBeTruthy();
  });

  it("turns the stitch count to danger and disables publish over 50 words", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(
      screen.getByPlaceholderText("continue the thread..."),
      "word ".repeat(51).trim(),
    );

    expect(screen.getByText("51 / 50 words").className).toContain("text-danger");
    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("caps the limit at the spool, shows over by, and disables publish past it", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ wordsUsedToday: 90 }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "one two three four five six seven eight nine ten eleven");

    expect(screen.getByText("11 / 10 words").className).toContain("text-danger");
    expect(screen.getByText("over by 1 word").className).toContain("text-danger");
    expect(screen.queryByText("-1 words left today")).toBeNull();
    expect(screen.getByText("your spool has 10 words left today.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("caps the limit at the room left in the thread and says so", async () => {
    const user = userEvent.setup();
    const thread = makeThread({ stitches: [makeStitch({ text: "word ".repeat(459).trim() })] });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "word ".repeat(23).trim());

    expect(screen.getByText("23 / 41 words")).toBeTruthy();
    expect(screen.getByText("this thread has room for 41 more words.")).toBeTruthy();
    expect(screen.getByText("77 words left today")).toBeTruthy();
    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("turns the count to danger and disables publish past the room left in the thread", async () => {
    const user = userEvent.setup();
    const thread = makeThread({ stitches: [makeStitch({ text: "word ".repeat(459).trim() })] });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "word ".repeat(42).trim());

    expect(screen.getByText("42 / 41 words").className).toContain("text-danger");
    expect(screen.getByText("58 words left today").className).not.toContain("text-danger");
    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hints that words need a letter or a number when the writing counts none", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "— — — …");

    expect(screen.getByText("words need a letter or a number.")).toBeTruthy();
    expect(screen.getByText("0 / 50 words")).toBeTruthy();
    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables publish when empty", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("publishes with the client, clears, and toasts stitched.", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "the tide turns ");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(client.addStitch).toHaveBeenCalledWith({
      threadId: "t1",
      text: "the tide turns",
      signature: "anonymous",
    });
    expect(await screen.findByText(/^stitched\. \d+ words? left today\./)).toBeTruthy();
    expect(box.value).toBe("");
  });

  it("describes the textarea by its counts and announces only at the limit", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ wordsUsedToday: 90 }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    const describedBy = box.getAttribute("aria-describedby") ?? "";
    expect(describedBy).not.toBe("");
    const countsText = describedBy
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(countsText).toContain("0 / 10 words");
    expect(countsText).toContain("10 words left today");

    await user.type(box, "one two three four five six seven eight nine ten");
    expect(await screen.findByText("word limit reached.", undefined, { timeout: 3000 })).toBeTruthy();
  });

  it("moves focus to the new stitch's knot after publishing", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(
      client,
      <>
        <StitchComposer thread={thread} />
        <button type="button" data-knot="1" aria-label="stitch 2 of 2">
          knot
        </button>
      </>,
    );

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(await screen.findByText(/^stitched\. \d+ words? left today\./)).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement?.getAttribute("data-knot")).toBe("1");
    });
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
    await user.type(screen.getByPlaceholderText("continue the thread..."), "quiet water");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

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
    expect(screen.getByText("anonymous, as this thread asks.")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread..."), "and then the harbour lights");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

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

    expect(screen.getByText("signing as moth light, as this thread asks.")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the light held");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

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

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the last word lands");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(await screen.findByText(/^stitched\. the thread is knotted — 10 hands\. \d+ words? left today\.$/)).toBeTruthy();
  });

  it("maps the error code to quiet copy, never the client message, and keeps the draft", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(new StitchedError("knotted", "raw client words"));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "the tide turns");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(await screen.findByText("this thread is knotted.")).toBeTruthy();
    expect(screen.queryByText("raw client words")).toBeNull();
    expect(box.value).toBe("the tide turns");
  });

  it("maps an unrecognized rejection to a generic line, never its message", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(new Error("raw client words"));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(await screen.findByText("something went wrong. try again.")).toBeTruthy();
    expect(screen.queryByText("raw client words")).toBeNull();
  });
});

describe("NewThreadButton", () => {
  it("header variant is a small primary write button that opens the dialog sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    const trigger = screen.getByRole("button", { name: "start a thread" });
    expect((trigger as HTMLButtonElement).disabled).toBe(false);

    await user.click(trigger);

    /* Words first: the sheet opens on the textarea with the seed visible;
       form, title and signing wait behind the one summary line. */
    expect(await screen.findByPlaceholderText("begin the thread...")).toBeTruthy();
    expect(screen.queryByPlaceholderText("optional, up to 6 words")).toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "fragment · no title · anonymous — change." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "use seed" })).toBeTruthy();
    expect(screen.getByText(SEED)).toBeTruthy();
    expect(mediaQueries).toContain("(max-width: 639px), (pointer: coarse)");

    await expandSheet(user);
    expect(screen.getByRole("radio", { name: "fragment" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "anonymous" }).getAttribute("aria-checked")).toBe("true");
  });

  it("inline variant opens the sheet from its quiet link", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="inline" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    expect(await screen.findByPlaceholderText("begin the thread...")).toBeTruthy();
  });

  it("at 0 words left write explains instead of opening the sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: makeMe({ wordsUsedToday: 100 }) }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    expect(await screen.findByText("no words left today — back tomorrow.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("begin the thread...")).toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
    expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull();
  });

  it("signed out opens the sign-in dialog instead of the sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
    expect(screen.queryByPlaceholderText("optional, up to 6 words")).toBeNull();
  });

  it("opens a thread with form, title, text, and signature, then navigates and toasts", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    await user.click(await screen.findByRole("radio", { name: "poem" }));
    await user.type(screen.getByPlaceholderText("optional, up to 6 words"), "last train north");
    await user.type(screen.getByPlaceholderText("begin the thread..."), "the signal failed north of the river");
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith({
      form: "poem",
      title: "last train north",
      text: "the signal failed north of the river",
      signature: "named",
      useSeed: false,
    });
    expect(await screen.findByText(/^thread opened\. others can stitch to it now\. \d+ words? left today\.$/)).toBeTruthy();
    expect(nav.push).toHaveBeenCalledWith("/t/t-new");
  });

  it("use seed inserts the word at the cursor, never replaces, and never removes", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.type(box, "the wall waits");
    box.setSelectionRange(4, 4);

    await user.click(screen.getByRole("button", { name: "use seed" }));
    await nextFrame();
    expect(box.value).toBe(`the ${SEED} wall waits`);

    /* Pressing again inserts again; it never takes the word away. */
    await user.click(screen.getByRole("button", { name: "use seed" }));
    await nextFrame();
    expect(box.value).toBe(`the ${SEED} ${SEED} wall waits`);
  });

  it("tags the thread with the seed only when the word stands in the opening", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.click(screen.getByRole("button", { name: "use seed" }));
    await nextFrame();
    expect(box.value).toBe(SEED);
    await user.type(box, " opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith({
      form: "fragment",
      title: null,
      text: `${SEED} opening`,
      signature: "anonymous",
      useSeed: true,
    });
  });

  it("does not tag the thread when the inserted seed is taken back out", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.click(screen.getByRole("button", { name: "use seed" }));
    await user.clear(box);
    await user.type(box, "a plain opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith({
      form: "fragment",
      title: null,
      text: "a plain opening",
      signature: "anonymous",
      useSeed: false,
    });
  });

  it("the seed variant opens the sheet with the seed word inserted", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="seed" startWithSeed />);

    await user.click(screen.getByRole("button", { name: `start a thread on ${SEED}` }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe(SEED);
    expect(screen.getByRole("button", { name: "use seed" })).toBeTruthy();
  });

  it("sends a null title and the fragment default when neither is chosen", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="inline" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "a short opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith({
      form: "fragment",
      title: null,
      text: "a short opening",
      signature: "anonymous",
      useSeed: false,
    });
  });

  it("disables open thread over the stitch limit and over the title limit", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = await screen.findByPlaceholderText("begin the thread...");
    await user.type(box, "word ".repeat(51).trim());
    expect(screen.getByText("51 / 50 words").className).toContain("text-danger");
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the title count and error and disables open thread past six words", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    const titleInput = screen.getByPlaceholderText("optional, up to 6 words") as HTMLInputElement;
    await user.type(titleInput, "one two three four five six seven");
    await user.type(screen.getByPlaceholderText("begin the thread..."), "some opening words");

    expect(screen.getByText("7 / 6 words").className).toContain("text-danger");
    expect(screen.getAllByText("titles are up to 6 words.").length).toBeGreaterThan(0);
    expect(titleInput.getAttribute("aria-invalid")).toBe("true");
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a 0 / 6 count and the letter-or-number hint for a punctuation-only title", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    await user.type(screen.getByPlaceholderText("optional, up to 6 words"), "!!! ???");
    await user.type(screen.getByPlaceholderText("begin the thread..."), "some opening words");

    expect(screen.getByText("0 / 6 words")).toBeTruthy();
    /* The SDK announcer repeats field errors for assistive tech, so allow both copies. */
    expect(screen.getAllByText("words need a letter or a number.").length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("caps the opening limit at the spool and says so", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: makeMe({ wordsUsedToday: 90 }) }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "one two three");

    expect(screen.getByText("3 / 10 words")).toBeTruthy();
    expect(screen.getByText("your spool has 10 words left today.")).toBeTruthy();
    expect(screen.getByText("7 words left today")).toBeTruthy();
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the draft for the session after closing and reopening", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    await user.type(await screen.findByPlaceholderText("optional, up to 6 words"), "kept title");
    await user.type(screen.getByPlaceholderText("begin the thread..."), "words I am not done with");
    await user.click(screen.getByRole("button", { name: "cancel" }));
    /* Let the words rest in the store before reopening, as a pause would. */
    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", text: "words I am not done with" }),
        );
      },
      { timeout: 3000 },
    );

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    /* Reopening shows the summary with the kept title; expanding shows both fields. */
    expect(await screen.findByRole("button", { name: "fragment · kept title · anonymous — change." })).toBeTruthy();
    expect(screen.getByText(/kept aside/)).toBeTruthy();
    await expandSheet(user);
    const titleInput = (await screen.findByPlaceholderText("optional, up to 6 words")) as HTMLInputElement;
    const box = screen.getByPlaceholderText("begin the thread...") as HTMLTextAreaElement;
    expect(titleInput.value).toBe("kept title");
    expect(box.value).toBe("words I am not done with");
  });

  it("keeps the draft after Escape closes the sheet", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "draft held by escape");
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("draft held by escape");
  });

  it("maps the error code to quiet copy, never the client message, and keeps the sheet open", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    vi.mocked(client.openThread).mockRejectedValueOnce(new StitchedError("no-words", "raw client words"));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "an opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(await screen.findByText("no words left today — back tomorrow.")).toBeTruthy();
    expect(screen.queryByText("raw client words")).toBeNull();
    expect(screen.getByPlaceholderText("begin the thread...")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("uses the drawer sheet on narrow or coarse pointers", async () => {
    mediaMatches = true;
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    expect(await screen.findByPlaceholderText("begin the thread...")).toBeTruthy();
    await expandSheet(user);
    expect(await screen.findByPlaceholderText("optional, up to 6 words")).toBeTruthy();
    expect(document.querySelector('[data-slot="drawer-content"]')).not.toBeNull();
    expect(mediaQueries).toContain("(max-width: 639px), (pointer: coarse)");
  });
});

describe("NewThreadPrompt", () => {
  it("opens the new-thread sheet signed in", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadPrompt />);

    await user.click(screen.getByRole("button", { name: "start a thread..." }));

    expect(await screen.findByPlaceholderText("begin the thread...")).toBeTruthy();
  });

  it("opens the sign-in dialog signed out", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null }));
    renderWith(client, <NewThreadPrompt />);

    await user.click(screen.getByRole("button", { name: "start a thread..." }));

    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
    expect(screen.queryByPlaceholderText("begin the thread...")).toBeNull();
  });

  it("at 0 words left shows a still no-words line instead of the prompt", () => {
    const { client } = makeFakeClient(makeState({ me: makeMe({ wordsUsedToday: 100 }) }));
    renderWith(client, <NewThreadPrompt />);

    expect(screen.getByText("no words left today")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start a thread/ })).toBeNull();
  });
});

describe("signing stated in words", () => {
  it("states a carried-over named signing, as last time", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("signing as moth light, as last time.")).toBeTruthy();
  });

  it("states a carried-over anonymous signing, as last time", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "anonymous" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("anonymous, as last time.")).toBeTruthy();
  });

  it("states the default anonymous signing for a first stitch", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("anonymous.")).toBeTruthy();
  });

  it("restates signing in words when the choice changes", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.click(screen.getByRole("radio", { name: "moth light" }));

    expect(screen.getByText("signing as moth light.")).toBeTruthy();
    expect(screen.queryByText("anonymous.")).toBeNull();
  });
});

describe("drafts that rest (stitch composer)", () => {
  it("reopens on the kept-aside words and signing, and discard lets them go", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({
        threads: [thread],
        drafts: [
          {
            kind: "stitch",
            threadId: "t1",
            text: "kept words",
            signature: "named",
            updatedAt: NOW,
          },
        ],
      }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    expect(box.value).toBe("kept words");
    expect(screen.getByText(/kept aside/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "moth light" }).getAttribute("aria-checked")).toBe("true");

    await user.click(screen.getByRole("button", { name: "discard" }));

    expect(box.value).toBe("");
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "t1" });
  });

  it("autosaves the draft as the words settle", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "resting words here");

    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "stitch",
            threadId: "t1",
            text: "resting words here",
            signature: null,
          }),
        );
      },
      { timeout: 3000 },
    );
  });

  it("spends the resting draft when the stitch is published", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "words to publish");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    await waitFor(() => {
      expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "t1" });
    });
  });
});

describe("read it back (stitch composer)", () => {
  it("shows the stitch typeset in the thread, then returns to editing intact", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns tonight");
    await user.click(screen.getByRole("button", { name: "read it back" }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    expect(screen.getByText("the tide turns tonight")).toBeTruthy();
    expect(screen.getByText("the ferry was late again")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();

    await user.click(screen.getByRole("button", { name: "read it back" }));

    const box = (await screen.findByPlaceholderText("continue the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("the tide turns tonight");
  });

  it("does nothing while there is nothing to read back", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.click(screen.getByRole("button", { name: "read it back" }));

    expect(screen.getByPlaceholderText("continue the thread...")).toBeTruthy();
    expect(screen.queryByText("once added, a stitch stays. short is fine.")).toBeNull();
  });
});

describe("seed gloss in the stitch composer", () => {
  it("tapping the seed word shows its one-line gloss, and again hides it", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ threads: [thread], seedGloss: "a sheltered place where ships moor" }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    await user.click(screen.getByRole("button", { name: /the seed harbour, show its meaning/ }));

    expect(await screen.findByText("harbour — a sheltered place where ships moor.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /the seed harbour, hide its meaning/ }));
    expect(screen.queryByText("harbour — a sheltered place where ships moor.")).toBeNull();
  });
});

describe("new-thread summary, draft and read back", () => {
  it("the summary line states form, title and signing, and tracks changes", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    expect(await screen.findByRole("button", { name: "fragment · no title · anonymous — change." })).toBeTruthy();

    await expandSheet(user);
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    expect(screen.getByText("signing as moth light.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "fragment · no title · moth light — hide." })).toBeTruthy();

    await user.type(screen.getByPlaceholderText("optional, up to 6 words"), "kept title");
    expect(screen.getByRole("button", { name: "fragment · kept title · moth light — hide." })).toBeTruthy();
  });

  it("opens the sheet focused on the textarea, words first", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await waitFor(
      () => {
        expect(document.activeElement).toBe(screen.getByPlaceholderText("begin the thread..."));
      },
      { timeout: 3000 },
    );
  });

  it("reopens on the kept-aside opening draft, and discard lets it go", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(
      makeState({
        drafts: [
          {
            kind: "new-thread",
            form: "poem",
            title: "kept title",
            text: "kept opening",
            signature: "named",
            updatedAt: NOW,
          },
        ],
      }),
    );
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("kept opening");
    expect(screen.getByText(/kept aside/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "poem · kept title · moth light — change." })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "discard" }));

    expect(box.value).toBe("");
    expect(screen.getByRole("button", { name: "fragment · no title · anonymous — change." })).toBeTruthy();
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "new-thread" });
  });

  it("autosaves the opening draft as the words settle", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "opening words rest");

    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", text: "opening words rest" }),
        );
      },
      { timeout: 3000 },
    );
  });

  it("reads the opening back typeset, then returns to editing intact", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "an opening line");
    await user.click(screen.getByRole("button", { name: "read it back" }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    expect(screen.getByText("an opening line")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "read it back" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("an opening line");
  });
});

describe("hand mark offer", () => {
  const offerTitle = "a hand mark, if you like.";
  const offerText = "it appears beside your named stitches";

  beforeEach(() => {
    window.localStorage.removeItem("st-hand-offer");
  });

  afterEach(() => {
    window.localStorage.removeItem("st-hand-offer");
  });

  async function publishFirstNamed() {
    const user = userEvent.setup();
    const box = screen.getByPlaceholderText("continue the thread...");
    await user.type(box, "a named first stitch");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    return user;
  }

  it("appears once after the first named stitch, and not now dismisses it for good", async () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);
    expect(screen.queryByText(offerTitle)).toBeNull();

    const user = await publishFirstNamed();
    /* A sheet of its own after the publish settles — never inside the toast. */
    const toastEl = await screen.findByText(/^stitched\. \d+ words? left today\.$/);
    expect(toastEl.textContent).not.toContain("hand mark");
    expect(await screen.findByText(offerTitle, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(new RegExp(offerText))).toBeTruthy();
    expect(screen.getByRole("button", { name: "not now" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "not now" }));
    await waitFor(() => expect(screen.queryByText(offerTitle)).toBeNull());
    expect(window.localStorage.getItem("st-hand-offer")).not.toBeNull();

    // A later named stitch does not bring it back.
    await user.type(screen.getByPlaceholderText("continue the thread..."), "a second named stitch");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect((await screen.findAllByText(/^stitched\. \d+ words? left today\./)).length).toBeGreaterThanOrEqual(2);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByText(offerTitle)).toBeNull();
  });

  it("does not appear when the offer was already dismissed", async () => {
    window.localStorage.setItem("st-hand-offer", "dismissed");
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);
    await publishFirstNamed();
    expect(await screen.findByText(/^stitched\. \d+ words? left today\./)).toBeTruthy();
    expect(screen.queryByText(offerTitle)).toBeNull();
  });

  it("does not appear after an anonymous first stitch, or when a mark already exists", async () => {
    const thread = makeThread();
    const anon = makeFakeClient(makeState({ threads: [thread] }));
    const { unmount } = renderWith(anon.client, <StitchComposer thread={thread} />);
    await publishFirstNamed();
    expect(await screen.findByText(/^stitched\. \d+ words? left today\./)).toBeTruthy();
    expect(screen.queryByText(offerTitle)).toBeNull();
    unmount();

    window.localStorage.removeItem("st-hand-offer");
    const marked = makeFakeClient(
      makeState({
        me: makeMe({
          lastSignature: "named",
          handMark: { id: "mine", width: 200, height: 70, strokes: [[1, 1, 9, 1, 9, 9]], createdAt: NOW },
        }),
        threads: [thread],
      }),
    );
    renderWith(marked.client, <StitchComposer thread={thread} />);
    await publishFirstNamed();
    expect(await screen.findByText(/^stitched\. \d+ words? left today\./)).toBeTruthy();
    expect(screen.queryByText(offerTitle)).toBeNull();
  });

  it("the offer sheet holds the pad and the typed-initials way in", async () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);
    await publishFirstNamed();
    expect(await screen.findByText(offerTitle, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByTestId("hand-mark-pad")).toBeTruthy();
    expect(screen.getByLabelText("type your initials")).toBeTruthy();
    expect(screen.getByRole("button", { name: "not now" })).toBeTruthy();
  });
});

describe("outside invite landing (?next)", () => {
  const thread = makeThread();

  beforeEach(() => {
    window.history.pushState({}, "", "/t/thread-1?next");
  });

  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("lands a signed-out reader on the composer, asking to sign in only when writing starts", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(await screen.findByText("reading needs no account. writing asks for a pen name.")).toBeTruthy();
    const box = screen.getByPlaceholderText("continue the thread...");
    expect(screen.queryByText("Sign in dialog")).toBeNull();

    await user.type(box, "h");
    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
  });

  it("without ?next, a signed-out reader still meets the sign-in gate", async () => {
    window.history.pushState({}, "", "/t/thread-1");
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(await screen.findByText(/sign in to add a stitch/)).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
  });
});
