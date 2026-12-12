import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import { countWords, localDate } from "@/domain/rules";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { Toaster } from "@/ui";
import { StitchComposer } from "./index";
import { inputSoundForDelta, typingSoundForKey } from "./sound-hooks";

vi.mock("@/features/me", async () => {
  const React = await import("react");
  return {
    SignInDialog: ({ open }: { open: boolean; onOpenChange: (open: boolean) => void }) =>
      open ? React.createElement("div", { role: "dialog", "aria-label": "Sign in" }, "Sign in dialog") : null,
  };
});

const NOW = "2026-12-11T09:00:00.000Z";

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
    },
  );
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

function makeThread(): Thread {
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
    stitches: [
      {
        id: "s-other",
        threadId: "t1",
        hand: "hand-other",
        signature: "named",
        penName: "heron",
        isMine: false,
        text: "the ferry was late again",
        createdAt: NOW,
      },
    ],
  };
}

function makeState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [makeThread()],
    notifications: [],
    seed: "harbour",
    now: NOW,
    readLanguages: [],
    ...overrides,
  };
}

/** Records publishes the way the real client does: words spent, today kept. */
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
    openThread: vi.fn<StitchedClient["openThread"]>(async () => {
      throw new Error("not used");
    }),
    addStitch: vi.fn<StitchedClient["addStitch"]>(async (input) => {
      seq += 1;
      const stitch: Stitch = {
        id: `s-new-${seq}`,
        threadId: input.threadId,
        hand: "hand-me",
        signature: input.signature,
        penName: null,
        isMine: true,
        text: input.text,
        createdAt: state.now,
      };
      const today = localDate(state.now);
      state = {
        ...state,
        me:
          state.me === null
            ? null
            : {
                ...state.me,
                wordsUsedToday: state.me.wordsUsedToday + countWords(input.text),
                keptDates: state.me.keptDates.includes(today)
                  ? state.me.keptDates
                  : [...state.me.keptDates, today],
              },
      };
      notify();
      return stitch;
    }),
    knot: vi.fn(async () => {}),
    invite: vi.fn(async () => {}),
    toggleKeep: vi.fn(async () => {}),
    toggleFollow: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    markNotificationsRead: vi.fn(async () => {}),
    setHandMark: vi.fn(async () => {}),
    search: vi.fn(async () => ({ writers: [], tags: [], threads: [] })),
    suggestTags: vi.fn(async () => []),
    setReadLanguages: vi.fn(async () => {}),
    getMyStats: vi.fn(async () => ({ threadsStitched: 0, keptCount: 0, anonymousStitches: 0, namedStitches: 0 })),
  };
  return client;
}

let fake: ReturnType<typeof makeFakeSound>;

beforeEach(() => {
  fake = makeFakeSound();
});

function renderComposer(client: StitchedClient, thread: Thread) {
  return render(
    <StitchedProvider client={client}>
      <FakeSoundProvider api={fake.api}>
        <Toaster>
          <StitchComposer thread={thread} />
        </Toaster>
      </FakeSoundProvider>
    </StitchedProvider>,
  );
}

describe("typingSoundForKey", () => {
  it("maps keys to their desk sounds", () => {
    expect(typingSoundForKey("a")).toBe("type.letter");
    expect(typingSoundForKey("Z")).toBe("type.letter");
    expect(typingSoundForKey("7")).toBe("type.letter");
    expect(typingSoundForKey(" ")).toBe("type.space");
    expect(typingSoundForKey(".")).toBe("type.punct");
    expect(typingSoundForKey(",")).toBe("type.punct");
    expect(typingSoundForKey("Enter")).toBe("type.newline");
    expect(typingSoundForKey("Backspace")).toBe("type.erase");
    expect(typingSoundForKey("Delete")).toBe("type.erase");
    expect(typingSoundForKey("Shift")).toBeNull();
    expect(typingSoundForKey("ArrowLeft")).toBeNull();
    expect(typingSoundForKey("Tab")).toBeNull();
  });
});

describe("composer typing sounds", () => {
  it("plays the mapped sound per key and ignores modifier shortcuts", () => {
    const client = makeFakeClient(makeState());
    renderComposer(client, makeThread());
    const box = screen.getByPlaceholderText("continue the thread...");

    for (const key of ["a", "Z", "5", " ", ".", "Enter", "Backspace"]) {
      fireEvent.keyDown(box, { key });
    }
    expect(fake.names()).toEqual([
      "type.letter",
      "type.letter",
      "type.letter",
      "type.space",
      "type.punct",
      "type.newline",
      "type.erase",
    ]);

    fake.plays.length = 0;
    fake.ducks.length = 0;
    fireEvent.keyDown(box, { key: "a", ctrlKey: true });
    fireEvent.keyDown(box, { key: "v", metaKey: true });
    fireEvent.keyDown(box, { key: "Enter", altKey: true });
    expect(fake.names()).toEqual([]);
    expect(fake.ducks).toEqual([]);
  });

  it("neither sounds nor ducks on navigation or modifier keys", () => {
    const client = makeFakeClient(makeState());
    renderComposer(client, makeThread());
    const box = screen.getByPlaceholderText("continue the thread...");

    for (const key of ["Shift", "ArrowLeft", "ArrowUp", "Home", "End", "CapsLock", "Escape"]) {
      fireEvent.keyDown(box, { key });
    }
    expect(fake.names()).toEqual([]);
    expect(fake.ducks).toEqual([]);
  });

  it("sounds and ducks from the input event when a keydown carries no key (IME or virtual keyboard)", () => {
    const client = makeFakeClient(makeState());
    renderComposer(client, makeThread());
    const box = screen.getByPlaceholderText("continue the thread...");

    fireEvent.keyDown(box, { key: "Unidentified" });
    expect(fake.names()).toEqual([]);
    expect(fake.ducks).toEqual([]);

    fireEvent.input(box, { target: { value: "h" } });
    expect(fake.names()).toEqual(["type.letter"]);
    expect(fake.ducks).toEqual([{ reason: "typing", active: true }]);

    fireEvent.input(box, { target: { value: "" } });
    expect(fake.names()).toEqual(["type.letter", "type.erase"]);
  });

  it("stays silent on paste", async () => {
    const user = userEvent.setup();
    const client = makeFakeClient(makeState());
    renderComposer(client, makeThread());
    const box = screen.getByPlaceholderText("continue the thread...");

    box.focus();
    await user.paste("pasted words that arrive all at once");
    expect(fake.count("type.letter")).toBe(0);
    expect(fake.ducks).toEqual([]);
  });

  it("reads typing sounds from value deltas", () => {
    expect(inputSoundForDelta("", "a")).toBe("type.letter");
    expect(inputSoundForDelta("a", "a ")).toBe("type.space");
    expect(inputSoundForDelta("a ", "a .")).toBe("type.punct");
    expect(inputSoundForDelta("a", "a\n")).toBe("type.newline");
    expect(inputSoundForDelta("ab", "a")).toBe("type.erase");
    expect(inputSoundForDelta("a", "a")).toBeNull();
    expect(inputSoundForDelta("", "x".repeat(21))).toBeNull();
  });

  it("ducks the music while typing and releases 1.4 s after the last key", () => {
    vi.useFakeTimers();
    const client = makeFakeClient(makeState());
    renderComposer(client, makeThread());
    const box = screen.getByPlaceholderText("continue the thread...");

    fireEvent.keyDown(box, { key: "a" });
    expect(fake.ducks).toEqual([{ reason: "typing", active: true }]);
    vi.advanceTimersByTime(1399);
    expect(fake.ducks).toEqual([{ reason: "typing", active: true }]);

    fireEvent.keyDown(box, { key: "b" });
    vi.advanceTimersByTime(1399);
    expect(fake.ducks.filter((duck) => !duck.active)).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fake.ducks).toEqual([
      { reason: "typing", active: true },
      { reason: "typing", active: true },
      { reason: "typing", active: false },
    ]);
  });

  it("plays type.limit once per approach and re-arms 5 words under", async () => {
    const user = userEvent.setup();
    const client = makeFakeClient(makeState({ me: makeMe({ wordsUsedToday: 90 }) }));
    renderComposer(client, makeThread());
    const box = screen.getByPlaceholderText("continue the thread...");

    await user.type(box, "one two three four five six seven eight nine ten");
    expect(fake.count("type.limit")).toBe(1);

    await user.type(box, " eleven");
    expect(fake.count("type.limit")).toBe(1);

    /* Back down past five words under the limit, then approach again. */
    await user.type(box, "{backspace}".repeat(34));
    await user.type(box, " five six seven eight nine ten");
    expect(fake.count("type.limit")).toBe(2);
  });
});

describe("publish sounds", () => {
  it("plays stitch.publish, then day.seal once for the day", async () => {
    const user = userEvent.setup();
    const client = makeFakeClient(makeState());
    renderComposer(client, makeThread());

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(fake.count("stitch.publish")).toBe(1);
    await waitFor(() => expect(fake.count("day.seal")).toBe(1), { timeout: 2000 });
    expect(fake.names().indexOf("stitch.publish")).toBeLessThan(fake.names().indexOf("day.seal"));

    await user.type(screen.getByPlaceholderText("continue the thread..."), "quiet water");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(fake.count("stitch.publish")).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(fake.count("day.seal")).toBe(1);
  });

  it("plays no seal when today was already kept before the publish", async () => {
    const user = userEvent.setup();
    const client = makeFakeClient(makeState({ me: makeMe({ keptDates: [localDate(NOW)] }) }));
    renderComposer(client, makeThread());

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(fake.count("stitch.publish")).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(fake.count("day.seal")).toBe(0);
  });

  it("plays spool.empty when a publish spends the last words", async () => {
    const user = userEvent.setup();
    const client = makeFakeClient(makeState({ me: makeMe({ wordsUsedToday: 97 }) }));
    renderComposer(client, makeThread());

    await user.type(screen.getByPlaceholderText("continue the thread..."), "one two three");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(fake.count("stitch.publish")).toBe(1);
    await waitFor(() => expect(fake.count("spool.empty")).toBe(1), { timeout: 3000 });
  });

  it("staggers thread.autoknot after the publish that fills the thread", async () => {
    const user = userEvent.setup();
    const base = makeThread();
    const opening = base.stitches[0] as Stitch;
    const thread: Thread = {
      id: base.id,
      form: base.form,
      title: base.title,
      seed: base.seed,
      tags: base.tags,
      lang: base.lang,
      dailyLineId: base.dailyLineId,
      dailyLineHead: base.dailyLineHead,
      createdAt: base.createdAt,
      knottedAt: null,
      keptByMe: false,
      stitches: [{ ...opening, text: "word ".repeat(459).trim() }],
    };
    const client = makeFakeClient(makeState({ threads: [thread] }));
    renderComposer(client, thread);

    const words = Array.from({ length: 41 }, (_, index) => `w${index}`).join(" ");
    await user.type(screen.getByPlaceholderText("continue the thread..."), words);
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(fake.count("stitch.publish")).toBe(1);
    /* The auto-knot lands after the publish settles, not in the same beat. */
    expect(fake.count("thread.autoknot")).toBe(0);
    await waitFor(() => expect(fake.count("thread.autoknot")).toBe(1), { timeout: 2000 });
    await waitFor(() => expect(fake.count("day.seal")).toBe(1), { timeout: 2000 });
    expect(fake.names().indexOf("thread.autoknot")).toBeLessThan(fake.names().indexOf("day.seal"));
  });

  it("plays no error when a failed publish explains itself with a toast", async () => {
    const user = userEvent.setup();
    const client = makeFakeClient(makeState());
    vi.mocked(client.addStitch).mockRejectedValue(new Error("boom"));
    renderComposer(client, makeThread());

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(await screen.findByText("something went wrong. try again.")).toBeTruthy();
    expect(fake.count("stitch.publish")).toBe(0);
    expect(fake.count("error")).toBe(0);
  });
});
