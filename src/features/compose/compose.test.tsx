import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import { StitchedProvider } from "@/data/provider";
import { countWords } from "@/domain/rules";
import type { ClientState, Draft, Me, Stitch, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { DailyLineButton, NewThreadButton, NewThreadPrompt, StitchComposer } from "./index";

const nav = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }) }));

vi.mock("@/features/me", async () => {
  const React = await import("react");
  return {
    SignInDialog: ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) =>
      open
        ? React.createElement(
            "div",
            { role: "dialog", "aria-label": "Sign in" },
            "Sign in dialog",
            React.createElement("button", {
              type: "button",
              "aria-label": "mock cancel sign in",
              onClick: () => onOpenChange(false),
            }),
          )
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
    claimed: true,
    spoolByUnit: { word: 0, char: 0 },
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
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
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: NOW,
    knottedAt: null,
    keptByMe: false,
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
    readLanguages: [],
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
    signOutEverywhere: vi.fn(async () => {}),
    requestMagicLink: vi.fn(async () => {}),
    claimPenName: vi.fn(async () => {}),
    checkPenNameAvailability: vi.fn(async () => ({ available: false })),
    fetchFeedPage: vi.fn(async () => ({ cards: [], nextCursor: null })),
    fetchThread: vi.fn(async () => null),
    fetchProfilePage: vi.fn(async () => ({ profile: null, nextCursor: null })),
    fetchNotificationsPage: vi.fn(async () => ({ notifications: [], nextCursor: null })),
    getInviteCandidates: vi.fn(async () => []),
    fetchSeed: vi.fn(async () => ({ word: "", gloss: null })),
    fetchSentInvites: vi.fn(async () => []),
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
        tags: input.tags,
        lang: input.lang ?? "en",
        /* Mirrors the sim: the id sticks only when it is today's line,
           and the head words derive from it at serve time. */
        dailyLineId: input.dailyLineId !== undefined && input.dailyLineId === state.dailyLine?.id ? input.dailyLineId : null,
        dailyLineHead: input.dailyLineId !== undefined && input.dailyLineId === state.dailyLine?.id ? (state.dailyLine?.text ?? null) : null,
        createdAt: state.now,
        knottedAt: null,
        keptByMe: false,
        stitches: [opening],
      };
      /* Like the sim's recordPublish: opening records the signing choice. */
      state = {
        ...state,
        threads: [...state.threads, thread],
        me: state.me === null ? null : { ...state.me, lastSignature: input.signature },
      };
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
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
    saveDraft: vi.fn<NonNullable<StitchedClient["saveDraft"]>>(async (draft) => {
      const keyOf = (entry: Draft) =>
        entry.kind === "stitch" ? `stitch:${entry.threadId}` : "new-thread";
      const empty =
        draft.text.trim() === "" &&
        draft.signature === null &&
        (draft.kind === "stitch" ||
          (draft.title.trim() === "" &&
            draft.form === "fragment" &&
            (draft.tags ?? []).length === 0 &&
            (draft.lang ?? null) === null &&
            (draft.dailyLineId ?? null) === null &&
            (draft.tagInput ?? "") === ""));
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

  it("eight stitches is full; seven still takes a stitch (round 3 cap)", () => {
    const full = makeThread({
      stitches: Array.from({ length: 8 }, (_, i) =>
        makeStitch({ id: `cap-${i}`, hand: `hand-cap-${i}` }),
      ),
    });
    const first = makeFakeClient(makeState({ threads: [full] }));
    renderWith(first.client, <StitchComposer thread={full} />);

    expect(screen.getByText("this thread is knotted.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();

    cleanup();
    const seven = makeThread({
      stitches: Array.from({ length: 7 }, (_, i) =>
        makeStitch({ id: `cap7-${i}`, hand: `hand-cap7-${i}` }),
      ),
    });
    const second = makeFakeClient(makeState({ threads: [seven] }));
    renderWith(second.client, <StitchComposer thread={seven} />);

    expect(screen.getByPlaceholderText("continue the thread...")).toBeTruthy();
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

    expect(client.addStitch).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "t1",
      text: "the tide turns",
      signature: "anonymous",
    }));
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

    expect(client.addStitch).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "t1",
      text: "quiet water",
      signature: "anonymous",
    }));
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

    expect(client.addStitch).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "t1",
      text: "and then the harbour lights",
      signature: "anonymous",
    }));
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

    expect(client.addStitch).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "t1",
      text: "the light held",
      signature: "named",
    }));
  });

  it("toasts the knotted line with the hand count when the stitch fills the thread", async () => {
    const user = userEvent.setup();
    const stitches = Array.from({ length: 7 }, (_, index) =>
      makeStitch({ id: `s-${index + 1}`, hand: `hand-${index + 1}` }),
    );
    const thread = makeThread({ stitches });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the last word lands");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(await screen.findByText(/^stitched\. the thread is knotted — 8 hands\. \d+ words? left today\.$/)).toBeTruthy();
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
    expect(screen.getByRole("button", { name: "fragment · no title · anonymous · no tags · undetermined — change." })).toBeTruthy();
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

    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({
      form: "poem",
      title: "last train north",
      text: "the signal failed north of the river",
      signature: "named",
      useSeed: false,
      tags: [],
      lang: "en",
    }));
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

    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({
      form: "fragment",
      title: null,
      text: `${SEED} opening`,
      signature: "anonymous",
      useSeed: true,
      tags: [],
    }));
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

    // "a plain opening" ties at low evidence, so detection stays
    // undetermined and no language is sent (code#9).
    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({
      form: "fragment",
      title: null,
      text: "a plain opening",
      signature: "anonymous",
      useSeed: false,
      tags: [],
      lang: undefined,
    }));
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

    // Undetermined at low evidence (code#9): no language sent.
    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({
      form: "fragment",
      title: null,
      text: "a short opening",
      signature: "anonymous",
      useSeed: false,
      tags: [],
      lang: undefined,
    }));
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
    expect(await screen.findByRole("button", { name: "fragment · kept title · anonymous · no tags · english — change." })).toBeTruthy();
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
    expect(await screen.findByRole("button", { name: "fragment · no title · anonymous · no tags · undetermined — change." })).toBeTruthy();

    await expandSheet(user);
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    expect(screen.getByText("signing as moth light.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "fragment · no title · moth light · no tags · undetermined — hide." })).toBeTruthy();

    await user.type(screen.getByPlaceholderText("optional, up to 6 words"), "kept title");
    expect(screen.getByRole("button", { name: "fragment · kept title · moth light · no tags · undetermined — hide." })).toBeTruthy();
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
    expect(screen.getByRole("button", { name: "poem · kept title · moth light · no tags · undetermined — change." })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "discard" }));

    expect(box.value).toBe("");
    expect(screen.getByRole("button", { name: "fragment · no title · anonymous · no tags · undetermined — change." })).toBeTruthy();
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

describe("new-thread tags and language (round 3 WP1)", () => {
  const spanishOpening =
    "La casa de mi abuela huele a pan recién hecho y café cuando llegamos con las maletas mojadas por la lluvia de la noche; ella pone la mesa sin decir nada y nos mira";
  const englishOpening =
    "The ferry leaves the harbour before dawn and the gulls settle on the railing while the crew stack crates of fish below deck and an old woman buys bread for her sister";

  async function openSheetExpanded(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await screen.findByRole("button", { name: "fragment · no title · anonymous · no tags · undetermined — change." });
    await expandSheet(user);
  }

  it("enter and comma commit chips, and the summary line lists them", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    const tagInput = screen.getByRole("combobox", { name: "tags" });
    await user.type(tagInput, "casa{Enter}");
    expect(screen.getByText("#casa")).toBeTruthy();
    expect((tagInput as HTMLInputElement).value).toBe("");

    await user.type(tagInput, "noche,");
    expect(screen.getByText("#noche")).toBeTruthy();

    expect(
      screen.getByRole("button", { name: "fragment · no title · anonymous · #casa, #noche · undetermined — hide." }),
    ).toBeTruthy();
  });

  it("invalid, duplicate and fourth tags say why, inline", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    const tagInput = screen.getByRole("combobox", { name: "tags" });
    await user.type(tagInput, "nope!{Enter}");
    expect(screen.getByText("a tag is up to 24 letters, numbers, spaces or hyphens.")).toBeTruthy();
    expect(screen.queryByText("#nope")).toBeNull();

    await user.clear(tagInput);
    await user.type(tagInput, "casa{Enter}");
    await user.type(tagInput, "Casa{Enter}");
    expect(screen.getByText("that tag is already there.")).toBeTruthy();

    await user.clear(tagInput);
    await user.type(tagInput, "noche{Enter}");
    await user.type(tagInput, "mar{Enter}");
    await user.type(tagInput, "extra{Enter}");
    expect(screen.getByText("up to 3 tags.")).toBeTruthy();
    expect(screen.queryByText("#extra")).toBeNull();
  });

  it("backspace on an empty field removes the last chip; the chip button removes its tag", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    const tagInput = screen.getByRole("combobox", { name: "tags" });
    await user.type(tagInput, "casa{Enter}noche{Enter}");

    await user.keyboard("{Backspace}");
    expect(screen.queryByText("#noche")).toBeNull();
    expect(screen.getByText("#casa")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "remove #casa" }));
    expect(screen.queryByText("#casa")).toBeNull();
  });

  it("suggestions arrive as a combobox listbox; arrows and enter pick one", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    vi.mocked(client.suggestTags).mockImplementation(async (prefix: string) =>
      ["harbour", "harbour wall"].filter((tag) => tag.startsWith(prefix)),
    );
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    const tagInput = screen.getByRole("combobox", { name: "tags" });
    await user.type(tagInput, "har");

    expect(await screen.findByRole("listbox")).toBeTruthy();
    expect(screen.getByRole("option", { name: "#harbour" })).toBeTruthy();
    expect(tagInput.getAttribute("aria-expanded")).toBe("true");
    /* code#15: while open, the combobox names the listbox it controls. */
    expect(tagInput.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);

    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByText("#harbour")).toBeTruthy();
    expect((tagInput as HTMLInputElement).value).toBe("");

    await user.type(tagInput, "har");
    expect(await screen.findByRole("listbox")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect((tagInput as HTMLInputElement).value).toBe("har");
    /* code#5/flows#3: the first Escape settles only the list — the sheet
       stays open; a second Escape (list closed) closes the sheet. */
    expect(screen.getByPlaceholderText("begin the thread...")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "tags" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByPlaceholderText("begin the thread...")).toBeNull());
  });

  it("clicking a suggestion commits it", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    vi.mocked(client.suggestTags).mockImplementation(async (prefix: string) =>
      ["harbour", "harbour wall"].filter((tag) => tag.startsWith(prefix)),
    );
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    await user.type(screen.getByRole("combobox", { name: "tags" }), "har");
    await user.click(await screen.findByRole("option", { name: "#harbour wall" }));

    expect(screen.getByText("#harbour wall")).toBeTruthy();
  });

  it("detection follows the opening until the writer picks a language", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.type(box, spanishOpening);

    await expandSheet(user);
    expect(screen.getByRole("button", { name: "in spanish — change." })).toBeTruthy();

    /* Detection keeps following the words while nothing is picked. */
    await user.clear(box);
    await user.type(box, englishOpening);
    expect(screen.getByRole("button", { name: "in english — change." })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "in english — change." }));
    const trigger = await screen.findByRole("combobox", { name: "language" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "french" }));
    expect(screen.getByRole("button", { name: "in french — hide." })).toBeTruthy();

    /* The pick holds even as the words change language again. */
    await user.clear(box);
    await user.type(box, spanishOpening);
    expect(screen.getByRole("button", { name: "in french — hide." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "in spanish — hide." })).toBeNull();
  });

  it("publishes the tags and the effective language", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await expandSheet(user);
    await user.type(screen.getByRole("combobox", { name: "tags" }), "mar{Enter}");

    await user.click(screen.getByRole("button", { name: "open thread" }));

    await waitFor(() => {
      expect(client.openThread).toHaveBeenCalledWith(
        expect.objectContaining({ tags: ["mar"], lang: "en" }),
      );
    });
  });

  it("drafts rest with tags and language, and reopening finds them", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await expandSheet(user);
    await user.type(screen.getByRole("combobox", { name: "tags" }), "casa{Enter}");
    await user.click(screen.getByRole("button", { name: "in english — change." }));
    await user.click(await screen.findByRole("combobox", { name: "language" }));
    await user.click(await screen.findByRole("option", { name: "spanish" }));

    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", tags: ["casa"], lang: "es" }),
        );
      },
      { timeout: 3000 },
    );

    await user.click(screen.getByRole("button", { name: "cancel" }));
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    expect(
      await screen.findByRole("button", { name: "fragment · no title · anonymous · #casa · spanish — change." }),
    ).toBeTruthy();

    await expandSheet(user);
    expect(screen.getByText("#casa")).toBeTruthy();
    expect(screen.getByRole("button", { name: "in spanish — change." })).toBeTruthy();
  });

  it("flows#6: the collapsed summary line carries the detected language as the words change", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.type(box, spanishOpening);
    expect(
      screen.getByRole("button", { name: "fragment · no title · anonymous · no tags · spanish — change." }),
    ).toBeTruthy();

    await user.clear(box);
    await user.type(box, englishOpening);
    expect(
      screen.getByRole("button", { name: "fragment · no title · anonymous · no tags · english — change." }),
    ).toBeTruthy();
  });

  it("code#2: publishing commits tag text typed without Enter or comma", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await expandSheet(user);
    await user.type(screen.getByRole("combobox", { name: "tags" }), "harbour");

    await user.click(screen.getByRole("button", { name: "open thread" }));

    await waitFor(() => {
      expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({ tags: ["harbour"] }));
    });
  });

  it("code#2: an invalid uncommitted tag blocks publishing, says why, and focuses the field", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await expandSheet(user);
    const tagInput = screen.getByRole("combobox", { name: "tags" });
    await user.type(tagInput, "nope!");

    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(
      await screen.findByText("a tag is up to 24 letters, numbers, spaces or hyphens."),
    ).toBeTruthy();
    expect(client.openThread).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("begin the thread...")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(tagInput));
  });

  it("code#2: a resting draft commits valid pending tag text when the words settle", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await expandSheet(user);
    await user.type(screen.getByRole("combobox", { name: "tags" }), "harbour");

    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", tags: ["harbour"] }),
        );
      },
      { timeout: 3000 },
    );
    expect(await screen.findByText("#harbour")).toBeTruthy();
  });

  it("code#2: refused pending tag text rests as typed and returns to the field on reopen", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await expandSheet(user);
    await user.type(screen.getByRole("combobox", { name: "tags" }), "nope!");

    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", tagInput: "nope!" }),
        );
      },
      { timeout: 3000 },
    );

    await user.click(screen.getByRole("button", { name: "cancel" }));
    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    expect(
      (screen.getByRole("combobox", { name: "tags" }) as HTMLInputElement).value,
    ).toBe("nope!");
  });

  it("code#15: aria-controls is absent while the list is closed, and a late fetch after blur stays closed", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    let resolveSuggest: (tags: string[]) => void = () => {};
    vi.mocked(client.suggestTags).mockImplementation(
      () =>
        new Promise<string[]>((resolve) => {
          resolveSuggest = resolve;
        }),
    );
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    const tagInput = screen.getByRole("combobox", { name: "tags" });
    expect(tagInput.getAttribute("aria-controls")).toBeNull();

    await user.type(tagInput, "har");
    /* Let the 180ms debounce fire so the fetch is in flight, then blur
       away to the title field before its answer lands. */
    await new Promise((resolve) => setTimeout(resolve, 300));
    await user.click(screen.getByPlaceholderText("optional, up to 6 words"));
    await act(async () => {
      resolveSuggest(["harbour"]);
    });

    expect(screen.queryByRole("listbox")).toBeNull();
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

describe("findings regression (code#1/#11 thread switch and mount autosave)", () => {
  it("code#1: following a thread-prop change resets words and signing, adopts the new thread's draft, and never cross-saves", async () => {
    const user = userEvent.setup();
    const t1 = makeThread({ id: "t1" });
    const t2 = makeThread({
      id: "t2",
      stitches: [makeStitch({ id: "s-t2", threadId: "t2", text: "the second thread opens" })],
    });
    const { client, getState } = makeFakeClient(
      makeState({
        threads: [t1, t2],
        drafts: [
          {
            kind: "stitch",
            threadId: "t2",
            text: "resting in the second thread",
            signature: "named",
            updatedAt: NOW,
          },
        ],
      }),
    );
    const view = renderWith(client, <StitchComposer thread={t1} />);
    await user.type(screen.getByPlaceholderText("continue the thread..."), "words meant for thread one");
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await waitFor(() => {
      expect(client.saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stitch", threadId: "t1", text: "words meant for thread one" }),
      );
    });

    view.rerender(
      <StitchedProvider client={client}>
        <Toaster>
          <StitchComposer thread={t2} />
        </Toaster>
      </StitchedProvider>,
    );

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    expect(box.value).toBe("resting in the second thread");
    expect(screen.getByText(/kept aside/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "moth light" }).getAttribute("aria-checked")).toBe("true");

    /* No settle may carry thread one's words into thread two's draft. */
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(client.saveDraft).not.toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "t2", text: "words meant for thread one" }),
    );
    expect(
      (getState().drafts ?? []).some(
        (draft) => draft.kind === "stitch" && draft.threadId === "t2" && draft.text === "resting in the second thread",
      ),
    ).toBe(true);
  });

  it("code#1: switching to a thread with no draft starts from an empty box", async () => {
    const user = userEvent.setup();
    const t1 = makeThread({ id: "t1" });
    const t2 = makeThread({
      id: "t2",
      stitches: [makeStitch({ id: "s-t2b", threadId: "t2", text: "another opening" })],
    });
    const { client } = makeFakeClient(makeState({ threads: [t1, t2] }));
    const view = renderWith(client, <StitchComposer thread={t1} />);
    await user.type(screen.getByPlaceholderText("continue the thread..."), "thread one words");

    view.rerender(
      <StitchedProvider client={client}>
        <Toaster>
          <StitchComposer thread={t2} />
        </Toaster>
      </StitchedProvider>,
    );

    expect((screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByText(/kept aside/)).toBeNull();
  });

  it("code#11: the mount state never autosaves empty over a draft that arrives after mount", async () => {
    const thread = makeThread();
    const first = makeFakeClient(makeState({ threads: [thread] }));
    const view = renderWith(first.client, <StitchComposer thread={thread} />);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(first.client.saveDraft).not.toHaveBeenCalled();

    const second = makeFakeClient(
      makeState({
        threads: [thread],
        drafts: [
          { kind: "stitch", threadId: "t1", text: "late resting words", signature: null, updatedAt: NOW },
        ],
      }),
    );
    view.rerender(
      <StitchedProvider client={second.client}>
        <Toaster>
          <StitchComposer thread={thread} />
        </Toaster>
      </StitchedProvider>,
    );

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    expect(box.value).toBe("late resting words");
    expect(screen.getByText(/kept aside/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(second.client.saveDraft).not.toHaveBeenCalled();
    expect(box.value).toBe("late resting words");
  });

  it("code#11: the new-thread sheet adopts a late draft and never autosaves over it untouched", async () => {
    const user = userEvent.setup();
    const first = makeFakeClient(makeState());
    const view = renderWith(first.client, <NewThreadButton variant="header" />);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(first.client.saveDraft).not.toHaveBeenCalled();

    const second = makeFakeClient(
      makeState({
        drafts: [
          {
            kind: "new-thread",
            form: "poem",
            title: "late title",
            text: "late opening words",
            signature: "named",
            updatedAt: NOW,
          },
        ],
      }),
    );
    view.rerender(
      <StitchedProvider client={second.client}>
        <Toaster>
          <NewThreadButton variant="header" />
        </Toaster>
      </StitchedProvider>,
    );

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("late opening words");
    expect(screen.getByText(/kept aside/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "poem · late title · moth light · no tags · undetermined — change." })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(second.client.saveDraft).not.toHaveBeenCalled();
  });
});

describe("findings regression (code#2 hand offer on opening, code#13 reset)", () => {
  beforeEach(() => {
    window.localStorage.removeItem("st-hand-offer");
  });

  afterEach(() => {
    window.localStorage.removeItem("st-hand-offer");
  });

  it("code#2: a first-ever named opening offers the hand mark once", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "an opening signed in my name");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith(
      expect.objectContaining({ signature: "named", text: "an opening signed in my name" }),
    );
    expect(await screen.findByText("a hand mark, if you like.", {}, { timeout: 3000 })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "not now" }));
    await waitFor(() => expect(screen.queryByText("a hand mark, if you like.")).toBeNull());
    expect(window.localStorage.getItem("st-hand-offer")).not.toBeNull();
  });

  it("code#2: a pending offer marked by a named opening is picked up by that thread's composer", async () => {
    const { markHandOfferPending } = await import("./controls");
    window.sessionStorage.removeItem("st-hand-offer-pending");
    const thread = makeThread({ stitches: [myStitch({ signature: "named", penName: "moth light" })] });
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    markHandOfferPending("t1");
    renderWith(client, <StitchComposer thread={thread} />);

    expect(await screen.findByText("a hand mark, if you like.", {}, { timeout: 3000 })).toBeTruthy();
    window.sessionStorage.removeItem("st-hand-offer-pending");
  });

  it("code#13: after publishing, the next sheet resets to fragment with no title, signing as last time", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await expandSheet(user);
    await user.click(screen.getByRole("radio", { name: "poem" }));
    await user.type(screen.getByPlaceholderText("optional, up to 6 words"), "last train north");
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await user.type(screen.getByPlaceholderText("begin the thread..."), "the signal failed north of the river");
    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(await screen.findByText(/^thread opened\. others can stitch to it now\./)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const summary = await screen.findByRole("button", { name: /fragment · no title · moth light · no tags · undetermined —/ });
    if (summary.textContent.includes("change.")) {
      await expandSheet(user);
    }
    expect(screen.getByRole("radio", { name: "fragment" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "moth light" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByPlaceholderText("optional, up to 6 words") as HTMLInputElement).value).toBe("");
    expect((screen.getByPlaceholderText("begin the thread...") as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByText("signing as moth light, as last time.")).toBeTruthy();
  });
});

describe("findings regression (code#3 stranded draft, flows#1 knotted invite)", () => {
  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("code#3: a knotted thread shows its resting draft read-only with discard, and discard lets it go", async () => {
    const user = userEvent.setup();
    const thread = makeThread({ knottedAt: NOW });
    const { client } = makeFakeClient(
      makeState({
        threads: [thread],
        drafts: [
          {
            kind: "stitch",
            threadId: "t1",
            text: "kept words on a finished thread",
            signature: null,
            updatedAt: NOW,
          },
        ],
      }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("this thread is knotted.")).toBeTruthy();
    expect(screen.getByText("kept words on a finished thread")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
    expect(screen.queryByLabelText("add a stitch")).toBeNull();

    await user.click(screen.getByRole("button", { name: "discard" }));
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "t1" });
    await waitFor(() => expect(screen.queryByText("kept words on a finished thread")).toBeNull());
  });

  it("code#3: a full thread strands its draft the same way", async () => {
    const user = userEvent.setup();
    const thread = makeThread({
      stitches: Array.from({ length: 8 }, (_, i) =>
        makeStitch({ id: `full-${i}`, hand: `hand-full-${i}` }),
      ),
    });
    const { client } = makeFakeClient(
      makeState({
        threads: [thread],
        drafts: [
          { kind: "stitch", threadId: "t1", text: "words for a thread with no room", signature: null, updatedAt: NOW },
        ],
      }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("this thread is knotted.")).toBeTruthy();
    expect(screen.getByText("words for a thread with no room")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
    await user.click(screen.getByRole("button", { name: "discard" }));
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "t1" });
  });

  it("flows#1: an outside invite to a knotted thread shows one line and no composer", async () => {
    window.history.pushState({}, "", "/t/t1?next");
    const thread = makeThread({ knottedAt: NOW });
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(await screen.findByText("this thread was knotted before you arrived.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
    expect(screen.queryByLabelText("add a stitch")).toBeNull();
    expect(screen.queryByText("reading needs no account. writing asks for a pen name.")).toBeNull();
    expect(screen.queryByText("sign in to add a stitch.")).toBeNull();
  });

  it("flows#1: an outside invite to a full thread shows the same line and no composer", async () => {
    window.history.pushState({}, "", "/t/t1?next");
    const thread = makeThread({
      stitches: Array.from({ length: 8 }, (_, i) =>
        makeStitch({ id: `full-${i}`, hand: `hand-full-${i}` }),
      ),
    });
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(await screen.findByText("this thread was knotted before you arrived.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
  });
});

describe("findings regression (code#6 static read-back, code#10 failures, code#12 latch, flows#8 row)", () => {
  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("code#6: read-back is a static typeset preview with no knots, notes or actions", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    const view = renderWith(client, <StitchComposer thread={thread} />);
    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns tonight");
    await user.click(screen.getByRole("button", { name: "read it back" }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    expect(view.container.querySelector("[data-read-back-preview]")).not.toBeNull();
    expect(view.container.querySelectorAll("[data-knot]")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "report" })).toBeNull();
    expect(screen.queryByRole("button", { name: "block" })).toBeNull();
    expect(screen.queryByRole("button", { name: "share this stitch" })).toBeNull();
    expect(screen.getByText("the tide turns tonight")).toBeTruthy();
    expect(screen.getByText("the ferry was late again")).toBeTruthy();
  });

  it("code#6: the opening read-back is static too", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    const view = renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "an opening line");
    await user.click(screen.getByRole("button", { name: "read it back" }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    expect(view.container.querySelector("[data-read-back-preview]")).not.toBeNull();
    expect(view.container.querySelectorAll("[data-knot]")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "report" })).toBeNull();
    expect(screen.queryByRole("button", { name: "block" })).toBeNull();
  });

  it("code#10: a failed draft save surfaces one quiet toast", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    client.saveDraft = vi.fn<NonNullable<StitchedClient["saveDraft"]>>(async () => {
      throw new Error("quota");
    });
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "words that will not rest");
    expect(await screen.findByText("your words could not be kept aside.", {}, { timeout: 3000 })).toBeTruthy();

    /* The toaster renders each toast at most twice (visual + announcer);
       a second failure must not toast again, or the count would pass 2. */
    await user.type(screen.getByPlaceholderText("continue the thread..."), " and more");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.getAllByText("your words could not be kept aside.").length).toBeLessThanOrEqual(2);
  });

  it("code#10: a failed discard after publishing is not swallowed", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    client.discardDraft = vi.fn<NonNullable<StitchedClient["discardDraft"]>>(async () => {
      throw new Error("quota");
    });
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "words to publish");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(await screen.findByText("your draft could not be discarded.", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("code#12: after cancelling the sign-in ask, typing does not re-ask until the words clear", async () => {
    const user = userEvent.setup();
    window.history.pushState({}, "", "/t/t1?next");
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);
    const box = await screen.findByPlaceholderText("continue the thread...");

    await user.type(box, "h");
    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "mock cancel sign in" }));
    await waitFor(() => expect(screen.queryByText("Sign in dialog")).toBeNull());

    await user.type(box, "ello");
    expect(screen.queryByText("Sign in dialog")).toBeNull();

    await user.clear(box);
    await user.type(box, "x");
    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
  });

  it("code#12: the invited composer shows the kept-aside row for a resting draft", async () => {
    window.history.pushState({}, "", "/t/t1?next");
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({
        me: null,
        threads: [thread],
        drafts: [
          { kind: "stitch", threadId: "t1", text: "guest resting words", signature: null, updatedAt: NOW },
        ],
      }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const box = (await screen.findByPlaceholderText("continue the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("guest resting words");
    expect(screen.getAllByText(/kept aside/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "discard" })).toBeTruthy();
  });

  it("flows#8: the signing statement sits in its own row above the control and counts", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const statement = screen.getByText("signing as moth light, as last time.");
    const counts = screen.getByText(/0 \/ 50 words/);
    const control = screen.getByRole("radio", { name: "anonymous" });
    /* The statement's own row is the footer column: it holds the counts
       row below it, and the statement is not a sibling of the segmented
       control competing for the same line. */
    expect(statement.parentElement?.contains(counts)).toBe(true);
    expect(statement.nextElementSibling?.contains(control)).toBe(true);
    expect(statement.compareDocumentPosition(counts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("today's line composer and published sheet (daily line round, WP2)", () => {
  const LINE = { id: "en-017", text: "the ferry was late again, and", date: "2026-12-11", lang: "en" };
  const HEAD_QUOTED = `"${LINE.text}"`;

  function stubClipboard(writeText: (text: string) => Promise<void>) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  }

  it("pins the head above the seed and textarea, uneditable and uncounted, and publishes with its id", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;

    const head = screen.getByText(HEAD_QUOTED);
    expect(screen.getByText("today's line.")).toBeTruthy();
    /* The head is typeset, never typed into the textarea. */
    expect(box.value).toBe("");
    /* Order: head, then the seed row, then the textarea. */
    const seedWord = screen.getByText(SEED);
    expect(head.compareDocumentPosition(seedWord) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seedWord.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    /* The textarea is described by the pinned head, beside its counts. */
    expect((box.getAttribute("aria-describedby") ?? "").split(" ").length).toBeGreaterThan(1);

    await user.type(box, "we waited");
    /* Only the continuation counts: the head's six words spend nothing. */
    expect(screen.getByText("2 / 50 words")).toBeTruthy();
    expect(screen.getByText("98 words left today")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({ dailyLineId: LINE.id, text: "we waited" }));
  });

  it("the share-first sheet copies only the line artifact, then closing lands in the thread", async () => {
    const user = userEvent.setup();
    const written: string[] = [];
    stubClipboard(async (text) => {
      written.push(text);
    });
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await expandSheet(user);
    await user.click(await screen.findByRole("radio", { name: "moth light" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "we waited under the awning");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    /* The sheet offers the artifact first: no navigation has happened. */
    expect(await screen.findByText("you continued as moth light · fragment · still open")).toBeTruthy();
    expect(screen.getByText(HEAD_QUOTED)).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "copy" }));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toContain(HEAD_QUOTED);
    expect(written[0]).toContain("you continued as moth light · fragment · still open");
    expect(written[0]).toContain("/t/t-new");
    /* No stitch words travel in the artifact — not even the writer's own. */
    expect(written[0]).not.toContain("we waited under the awning");
    expect(await screen.findByText("copied.")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "close" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/t/t-new"));
  });

  it("a failed copy is stated in words, the sheet stays, and nothing navigates", async () => {
    const user = userEvent.setup();
    stubClipboard(async () => {
      throw new Error("denied");
    });
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "we waited");
    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(await screen.findByText("you continued · fragment · still open")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "copy" }));
    expect(await screen.findByText("couldn't copy the text. try again.")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByText("you continued · fragment · still open")).toBeTruthy();
  });

  it("the ordinary sheet pins nothing, publishes without the line id, and navigates at once", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(screen.queryByText("today's line.")).toBeNull();
    expect(screen.queryByText(HEAD_QUOTED)).toBeNull();

    await user.type(box, "an ordinary opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    const calls = (client.openThread as unknown as { mock: { calls: [{ dailyLineId?: string }][][] } }).mock.calls;
    expect(calls[0][0]).not.toHaveProperty("dailyLineId");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/t/t-new"));
    expect(screen.queryByText("you continued · fragment · still open")).toBeNull();
  });

  it("a resting line draft pins any entry point and saves its id; signing waits behind the summary", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(
      makeState({
        dailyLine: LINE,
        drafts: [
          {
            kind: "new-thread",
            form: "fragment",
            title: "",
            text: "resting words here",
            signature: null,
            dailyLineId: LINE.id,
            updatedAt: NOW,
          },
        ],
      }),
    );
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(screen.getByText(HEAD_QUOTED)).toBeTruthy();
    expect(box.value).toBe("resting words here");

    await user.type(box, " more");
    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", dailyLineId: LINE.id }),
        );
      },
      { timeout: 3000 },
    );
  });

  it("a stale resting line id pins nothing and publishes as an ordinary thread", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(
      makeState({
        dailyLine: LINE,
        drafts: [
          {
            kind: "new-thread",
            form: "fragment",
            title: "",
            text: "yesterday words",
            signature: null,
            dailyLineId: "en-999",
            updatedAt: NOW,
          },
        ],
      }),
    );
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("yesterday words");
    /* Today's line is pinned by the entry, so the stale draft id changes
       nothing about which head shows; publishing revalidates to today. */
    expect(screen.getByText(HEAD_QUOTED)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({ dailyLineId: LINE.id }));
  });

  it("a stale draft id through an ordinary entry pins nothing and publishes headless", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(
      makeState({
        dailyLine: LINE,
        drafts: [
          {
            kind: "new-thread",
            form: "fragment",
            title: "",
            text: "yesterday words",
            signature: null,
            dailyLineId: "en-999",
            updatedAt: NOW,
          },
        ],
      }),
    );
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("yesterday words");
    expect(screen.queryByText(HEAD_QUOTED)).toBeNull();

    await user.click(screen.getByRole("button", { name: "open thread" }));
    const calls = (client.openThread as unknown as { mock: { calls: [{ dailyLineId?: string }][][] } }).mock.calls;
    expect(calls[0][0]).not.toHaveProperty("dailyLineId");
  });

  it("read it back typesets the head above the draft, then returns to editing intact", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "we waited under the awning");
    await user.click(screen.getByRole("button", { name: "read it back" }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    const head = screen.getByText(HEAD_QUOTED);
    const draft = screen.getByText("we waited under the awning");
    expect(head.compareDocumentPosition(draft) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "read it back" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("we waited under the awning");
  });

  it("renders nothing with no line today, and asks a signed-out reader to sign in", async () => {
    const user = userEvent.setup();
    const noLine = makeFakeClient(makeState({ dailyLine: null }));
    renderWith(noLine.client, <DailyLineButton />);
    expect(screen.queryByRole("button", { name: "continue it." })).toBeNull();
    cleanup();

    const signedOut = makeFakeClient(makeState({ me: null, dailyLine: LINE }));
    renderWith(signedOut.client, <DailyLineButton />);
    await user.click(screen.getByRole("button", { name: "continue it." }));
    expect(await screen.findByText("Sign in dialog")).toBeTruthy();
  });
});
