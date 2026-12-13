import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { Toaster } from "@/ui";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { SignInDialog } from "@/features/me/sign-in-dialog";
import { DailyLineButton, NewThreadButton, StitchComposer } from "./index";

const nav = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }) }));

// The real SignInDialog mounts beside the composer in renderWith
// (sim mode): the write-first gate opens it through the registered
// opener, exactly as the app header mounts it in production.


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
  const merged: Me = {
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
  // Keep the frozen invariant wordsUsedToday === spoolByUnit.word
  // (ScriptMeter reads the per-unit pool): a wordsUsedToday override
  // without an explicit spoolByUnit moves both.
  if (overrides.wordsUsedToday !== undefined && overrides.spoolByUnit === undefined) {
    merged.spoolByUnit = { ...merged.spoolByUnit, word: overrides.wordsUsedToday };
  }
  return merged;
}

function makeStitch(overrides: Partial<Stitch>): Stitch {
  return {
    id: "s-other",
    threadId: "t1",
    parentStitchId: null,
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
  const base: Thread = {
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
    strands: [],
    ...overrides,
  };
  const stitches = base.stitches.map((stitch, index) =>
    index === 0 || stitch.parentStitchId !== null
      ? stitch
      : { ...stitch, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: overrides.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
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
  // Plan 14b step 2: the shared fake harness over caller-held state
  // (was a hand-rolled client literal). Methods these tests assert
  // on wrap the harness behaviour in vi.fn spies.
  const client = makeFakeStitchedClient(initial);
  const spy = <Args extends unknown[], R>(
    fn: ((...args: Args) => Promise<R>) | undefined,
  ) =>
    fn === undefined
      ? fn
      : vi.fn(async (...args: Args): Promise<R> => fn(...args));
  client.signIn = spy(client.signIn)!;
  client.openThread = spy(client.openThread)!;
  client.addStitch = spy(client.addStitch)!;
  client.knot = spy(client.knot)!;
  client.invite = spy(client.invite)!;
  client.toggleKeep = spy(client.toggleKeep)!;
  client.toggleFollow = spy(client.toggleFollow)!;
  client.block = spy(client.block)!;
  client.report = spy(client.report)!;
  client.setHandMark = spy(client.setHandMark)!;
  client.suggestTags = spy(client.suggestTags)!;
  client.getMyStats = spy(client.getMyStats)!;
  client.saveDraft = spy(client.saveDraft);
  client.discardDraft = spy(client.discardDraft);
  return { client, getState: () => client.getSnapshot() };
}

function renderWith(client: StitchedClient, ui: ReactNode) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <SignInDialog open={false} onOpenChange={() => {}} />
        {ui}
      </Toaster>
    </StitchedProvider>,
  );
}

/** Let the insert-seed frame callback restore focus and selection. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Open one option field from the chips row under the textarea (ui1). */
async function openOptionField(user: ReturnType<typeof userEvent.setup>, name: RegExp): Promise<void> {
  await user.click(screen.getByRole("button", { name }));
}
const openFormField = (user: ReturnType<typeof userEvent.setup>) => openOptionField(user, /^form:/);
const openTitleField = async (user: ReturnType<typeof userEvent.setup>) => {
  void user; /* title stands in the sheet already (W7) */
};
const openTagsField = (user: ReturnType<typeof userEvent.setup>) => openOptionField(user, /^tags/);
const openLanguageField = (user: ReturnType<typeof userEvent.setup>) => openOptionField(user, /^language/);
const openSigningField = (user: ReturnType<typeof userEvent.setup>) =>
  openOptionField(user, /(change signing|hide signing)\.$/);

describe("StitchComposer blocked reasons", () => {
  it("signed-out composes freely and asks for a pen name only at publish", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...");
    expect(screen.queryByText("sign in to add a stitch.")).toBeNull();
    /* F6/F7: no empty named segment, no spool promised signed out. */
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText("signing asks for a pen name at publish.")).toBeTruthy();
    expect(screen.getByText("0 / 50 words")).toBeTruthy();
    expect(screen.queryByText(/words left today/)).toBeNull();
    await user.type(box, "hello from outside");

    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    const nameInput = await screen.findByLabelText("pen name");
    fireEvent.change(nameInput, { target: { value: "wren" } });
    await user.click(screen.getByRole("button", { name: "sign in", hidden: true }));

    await waitFor(() =>
      expect(client.addStitch).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: thread.id, text: "hello from outside" }),
      ),
    );
    expect(await screen.findByText(/stitched\. \d+ words? left today\./)).toBeTruthy();
  });

  it("knotted shows its reason and no form", () => {
    const thread = makeThread({ knottedAt: "2026-12-11T10:00:00.000Z" });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const reason = screen.getByText("this thread is knotted.");
    expect(reason).toBeTruthy();
    /* R5: block reasons render in mono, never the serif reading voice. */
    expect(reason.className).toContain("font-mono");
    expect(reason.className).not.toContain("font-serif");
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
  });

  it("R5: a signed-out reader on a knotted thread gets the mono reason, never a composer", () => {
    const thread = makeThread({ knottedAt: "2026-12-11T10:00:00.000Z" });
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("this thread is knotted.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();
    expect(screen.queryByRole("button", { name: "add a stitch" })).toBeNull();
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

    /* The seed offer is one quiet tappable word-row button. */
    expect(screen.getByRole("button", { name: `seed: ${SEED}.` })).toBeTruthy();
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

    await user.click(screen.getByRole("button", { name: `seed: ${SEED}.` }));
    await nextFrame();
    expect(box.value).toBe(`the ${SEED} wall`);
    expect(screen.getByText("3 / 50 words")).toBeTruthy();

    /* A second press inserts again; the word is never removed for you. */
    await user.click(screen.getByRole("button", { name: `seed: ${SEED}.` }));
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

    /* The visible compact meter turns danger; the full sentence stays hidden for AT. */
    expect(screen.getByText(/51\/50/).className).toContain("text-danger");
    expect(screen.getByText("51 / 50 words")).toBeTruthy();
    /* F-16: over-limit says why in words, not colour alone. */
    expect(screen.getByText("a stitch is at most 50 words and 400 characters.")).toBeTruthy();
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

    // ScriptMeter counts to the stitch cap; the spool binds via the
    // reason line and the disabled publish.
    expect(screen.getByText("11 / 50 words")).toBeTruthy();
    expect(screen.getByText("over by 1 word")).toBeTruthy();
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

    expect(screen.getByText("23 / 50 words")).toBeTruthy();
    expect(screen.getByText("this thread has room for 41 more words.")).toBeTruthy();
    expect(screen.getByText("77 words left today")).toBeTruthy();
    expect((screen.getByRole("button", { name: "add a stitch" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables publish past the room left in the thread (meter counts to the stitch cap)", async () => {
    const user = userEvent.setup();
    const thread = makeThread({ stitches: [makeStitch({ text: "word ".repeat(459).trim() })] });
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    // paste, not type: 209 keystrokes outrun the 5 s timeout on a loaded machine.
    await user.click(screen.getByPlaceholderText("continue the thread..."));
    await user.paste("word ".repeat(42).trim());

    expect(screen.getByText("42 / 50 words")).toBeTruthy();
    expect(screen.getByText("58 words left today")).toBeTruthy();
    expect(screen.getByText("this thread has room for 41 more words.")).toBeTruthy();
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
      signature: "named",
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
    expect(countsText).toContain("0 / 50 words");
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

    const toggle = screen.getByRole("button", { name: "signing as moth light, as last time. change signing." });
    expect(toggle.textContent).toContain("as moth light.");
    expect(screen.queryByRole("radio")).toBeNull();

    await user.click(toggle);
    expect(screen.getByText("anonymous.")).toBeTruthy();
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
    /* Locked signing is plain words, never a door. */
    expect(screen.queryByRole("button", { name: /change signing/ })).toBeNull();
    expect(screen.getByText("anonymous.")).toBeTruthy();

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

    expect(screen.queryByRole("button", { name: /change signing/ })).toBeNull();
    expect(screen.getByText("as moth light.")).toBeTruthy();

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

describe("collision (strands, ST3)", () => {
  const opening = () =>
    makeThread({
      stitches: [
        makeStitch({ id: "s1", parentStitchId: null, text: "the ferry was late again" }),
      ],
    });
  const theirs = (overrides: Partial<Stitch> = {}) =>
    makeStitch({
      id: "s-theirs",
      parentStitchId: "s1",
      hand: "hand-joost",
      penName: "joost v.",
      text: "the warp sang softly today",
      ...overrides,
    });
  const moved = (newStitches: Stitch[]) =>
    new StitchedError("thread-moved", "raw client words", { newStitches });

  it("opens the collision panel on thread-moved: their stitch, the kept words, two equal choices", async () => {
    const user = userEvent.setup();
    const thread = opening();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(moved([theirs()]));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "and the shed kept its quiet");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    /* The seam carried the aim: the stitch the writer was continuing. */
    const firstCall = vi.mocked(client.addStitch).mock.calls[0]?.[0];
    expect(firstCall).toEqual(expect.objectContaining({ afterStitchId: "s1" }));
    expect(firstCall?.startStrand).toBeFalsy();

    const panel = await screen.findByText("someone stitched while you wrote.");
    expect(panel.closest("[data-collision-panel]")).toBeTruthy();
    expect(screen.getByText("the warp sang softly today")).toBeTruthy();
    expect(screen.getByText("joost v. · 5 words")).toBeTruthy();
    expect(screen.getByText("your words are kept.")).toBeTruthy();
    /* F15: the panel stands below the draft, not over it. */
    expect(
      box.compareDocumentPosition(panel.closest("[data-collision-panel]") as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "add mine after theirs." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "start a strand from where i was." })).toBeTruthy();
    /* The draft is untouched and still editable under the panel. */
    expect(box.value).toBe("and the shed kept its quiet");
    await user.type(box, " still");
    expect(box.value).toBe("and the shed kept its quiet still");
    /* Nothing published until a choice is pressed; the raw client words never show. */
    expect(vi.mocked(client.addStitch).mock.calls).toHaveLength(1);
    expect(screen.queryByText("raw client words")).toBeNull();
  });

  it("add mine after theirs retries after the last unseen stitch with the same mutation id, then settles", async () => {
    const user = userEvent.setup();
    const thread = opening();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(moved([theirs()]));
    const { container } = renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "my words follow");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    await screen.findByText("someone stitched while you wrote.");
    await user.click(screen.getByRole("button", { name: "add mine after theirs." }));

    await waitFor(() => expect(container.querySelector("[data-collision-panel]")).toBeNull());
    const calls = vi.mocked(client.addStitch).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[0]).toEqual(
      expect.objectContaining({ afterStitchId: "s-theirs", text: "my words follow" }),
    );
    expect(calls[1]?.[0]?.clientMutationId).toBe(calls[0]?.[0]?.clientMutationId);
    expect(screen.queryByText("someone stitched while you wrote.")).toBeNull();
  });

  it("start a strand from where i was retries as a sibling of the stitch the writer was on", async () => {
    const user = userEvent.setup();
    const thread = opening();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(moved([theirs()]));
    const { container } = renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "my own way");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    await screen.findByText("someone stitched while you wrote.");
    await user.click(screen.getByRole("button", { name: "start a strand from where i was." }));

    await waitFor(() => expect(container.querySelector("[data-collision-panel]")).toBeNull());
    const calls = vi.mocked(client.addStitch).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[0]).toEqual(
      expect.objectContaining({ afterStitchId: "s1", startStrand: true }),
    );
    expect(calls[1]?.[0]?.clientMutationId).toBe(calls[0]?.[0]?.clientMutationId);
  });

  it("bylines an anonymous unseen stitch as anonymous, with its word count", async () => {
    const user = userEvent.setup();
    const thread = opening();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(
      moved([theirs({ signature: "anonymous", penName: null })]),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "my words");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(await screen.findByText("anonymous · 5 words")).toBeTruthy();
  });

  it("a second move refreshes the panel and keeps the original stitch for the strand choice", async () => {
    const user = userEvent.setup();
    const thread = opening();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    const second = theirs({ id: "s-second", parentStitchId: "s-theirs", text: "i left the shuttle waiting" });
    vi.mocked(client.addStitch).mockRejectedValueOnce(moved([theirs()]));
    vi.mocked(client.addStitch).mockRejectedValueOnce(moved([second]));
    const { container } = renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "my words");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    await screen.findByText("someone stitched while you wrote.");
    await user.click(screen.getByRole("button", { name: "add mine after theirs." }));

    expect(await screen.findByText("i left the shuttle waiting")).toBeTruthy();
    expect(screen.queryByText("the warp sang softly today")).toBeNull();
    await user.click(screen.getByRole("button", { name: "start a strand from where i was." }));
    await waitFor(() => expect(container.querySelector("[data-collision-panel]")).toBeNull());
    const calls = vi.mocked(client.addStitch).mock.calls;
    expect(calls[2]?.[0]).toEqual(
      expect.objectContaining({ afterStitchId: "s1", startStrand: true }),
    );
  });

  it("falls back to the quiet toast when thread-moved carries no new stitches", async () => {
    const user = userEvent.setup();
    const thread = opening();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(
      new StitchedError("thread-moved", "raw client words"),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "my words stay");
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(await screen.findByText("someone stitched while you wrote. your words are kept.")).toBeTruthy();
    expect(screen.queryByText("someone stitched while you wrote.")).toBeNull();
    expect(box.value).toBe("my words stay");
  });

  it("keeps the captured aim when the thread grows under the writer (never silently retargets)", async () => {
    const user = userEvent.setup();
    const first = opening();
    const grown = makeThread({
      stitches: [
        makeStitch({ id: "s1", parentStitchId: null, text: "the ferry was late again" }),
        theirs(),
      ],
    });
    const { client } = makeFakeClient(makeState({ threads: [first] }));
    vi.mocked(client.addStitch).mockRejectedValueOnce(moved([theirs()]));
    const view = renderWith(client, <StitchComposer thread={first} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "while someone wrote");
    view.rerender(
      <StitchedProvider client={client}>
        <Toaster>
          <SignInDialog open={false} onOpenChange={() => {}} />
          <StitchComposer thread={grown} />
        </Toaster>
      </StitchedProvider>,
    );
    await user.click(screen.getByRole("button", { name: "add a stitch" }));

    expect(await screen.findByText("someone stitched while you wrote.")).toBeTruthy();
    expect(client.addStitch).toHaveBeenCalledWith(expect.objectContaining({ afterStitchId: "s1" }));
  });

  it("reads the word room and its reason along the aim strand, not the whole thread", async () => {
    const user = userEvent.setup();
    const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
    const split = makeThread({
      stitches: [
        makeStitch({ id: "s1", parentStitchId: null, text: words(300) }),
        makeStitch({ id: "s2", parentStitchId: "s1", hand: "hand-b", text: words(300) }),
        makeStitch({ id: "s3", parentStitchId: "s1", hand: "hand-c", text: words(190) }),
      ],
    });
    const { client } = makeFakeClient(makeState({ threads: [split] }));
    renderWith(client, <StitchComposer thread={split} />);

    /* Aim path s1+s3 holds 490 of 500 words: the strand binds at 10,
       though the whole thread (790 words) is past the old whole-thread
       room entirely. */
    expect(screen.getByText("this strand has room for 10 more words.")).toBeTruthy();
    const box = screen.getByPlaceholderText("continue the thread...");
    await user.type(box, words(10));
    expect(screen.getByRole("button", { name: "add a stitch" }).hasAttribute("disabled")).toBe(false);
    await user.type(box, " word");
    expect(screen.getByRole("button", { name: "add a stitch" }).hasAttribute("disabled")).toBe(true);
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
       the options sit in a visible chips row, their fields tucked away. */
    expect(await screen.findByPlaceholderText("begin the thread...")).toBeTruthy();
    expect(screen.getByPlaceholderText("up to 6 words")).toBeTruthy();
    expect(screen.getByText("title (optional).")).toBeTruthy();
    expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "form: fragment. change the form." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^title/ })).toBeNull();
    expect(screen.getByRole("button", { name: "tags, none yet. add tags." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "language, not detected. change." })).toBeTruthy();
    /* W3: signing defaults to the pen name. */
    expect(screen.getByRole("button", { name: "signing as moth light. change signing." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "use seed" })).toBeTruthy();
    expect(screen.getByText(SEED)).toBeTruthy();
    expect(mediaQueries).toContain("(max-width: 639px), (pointer: coarse)");

    await openFormField(user);
    expect(screen.getByRole("radio", { name: "fragment" }).getAttribute("aria-checked")).toBe("true");
    await openSigningField(user);
    expect(screen.getByRole("radio", { name: "moth light" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "anonymous" }).getAttribute("aria-checked")).toBe("false");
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

  it("signed out opens the sheet and asks for a pen name only at publish", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "opened from outside",
    );
    await user.click(screen.getByRole("button", { name: "open thread" }));

    const nameInput = await screen.findByLabelText("pen name");
    fireEvent.change(nameInput, { target: { value: "wren" } });
    await user.click(screen.getByRole("button", { name: "sign in", hidden: true }));

    await waitFor(() =>
      expect(client.openThread).toHaveBeenCalledWith(
        expect.objectContaining({ text: "opened from outside" }),
      ),
    );
  });

  it("opens a thread with form, title, text, and signature, then navigates and toasts", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await openFormField(user);
    await user.click(await screen.findByRole("radio", { name: "poem" }));
    await openTitleField(user);
    await user.type(screen.getByPlaceholderText("up to 6 words"), "last train north");
    await user.type(screen.getByPlaceholderText("begin the thread..."), "the signal failed north of the river");
    await openSigningField(user);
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
    expect(nav.push).toHaveBeenCalledWith(expect.stringMatching(/^\/t\/thread-fake-/));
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
      signature: "named",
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
      signature: "named",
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

    /* F-17: the first typed character never fuses into the prefilled seed. */
    await user.type(box, "the");
    expect(box.value).toBe(`${SEED} the`);
  });

  it("F-19: the seed door stands down at zero spool like every other door", () => {
    const { client } = makeFakeClient(makeState({ me: makeMe({ wordsUsedToday: 100 }) }));
    renderWith(client, <NewThreadButton variant="seed" startWithSeed />);

    expect(screen.queryByRole("button", { name: `start a thread on ${SEED}` })).toBeNull();
    expect(screen.getByText("no words left today.")).toBeTruthy();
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
      signature: "named",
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
    /* The sheet footer meter is compact (wave 4 sheets): "51/50". */
    expect(screen.getByText("51/50").className).toContain("text-danger");
    /* F-16: the sentence, in both composers. */
    expect(screen.getByText("a stitch is at most 50 words and 400 characters.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(true);
  }, 20_000);

  it("shows the title count and error and disables open thread past six words", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await openTitleField(user);
    const titleInput = screen.getByPlaceholderText("up to 6 words") as HTMLInputElement;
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
    await openTitleField(user);
    await user.type(screen.getByPlaceholderText("up to 6 words"), "!!! ???");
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

    expect(screen.getByText("3/50")).toBeTruthy();
    expect(screen.getByText("your spool has 10 words left today.")).toBeTruthy();
    expect(screen.getByText("7 left today")).toBeTruthy();
    expect((screen.getByRole("button", { name: "open thread" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the draft for the session after closing and reopening", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await openTitleField(user);
    await user.type(await screen.findByPlaceholderText("up to 6 words"), "kept title");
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

    /* Reopening shows the title field with the kept title (W7); no
       kept-aside row stands over the words (W6/W9). */
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(screen.getByRole("button", { name: "clear." })).toBeTruthy();
    const titleInput = (await screen.findByPlaceholderText("up to 6 words")) as HTMLInputElement;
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
    await openTitleField(user);
    expect(await screen.findByPlaceholderText("up to 6 words")).toBeTruthy();
    expect(document.querySelector('[data-slot="drawer-content"]')).not.toBeNull();
    expect(mediaQueries).toContain("(max-width: 639px), (pointer: coarse)");
  });
});

describe("signing stated in words", () => {
  it("states a carried-over named signing, as last time", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    /* Visible words are short; the full statement rides the toggle's name. */
    expect(screen.getByText("as moth light.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "signing as moth light, as last time. change signing." })).toBeTruthy();
  });

  it("states a carried-over anonymous signing, as last time", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "anonymous" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("anonymous.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "anonymous, as last time. change signing." })).toBeTruthy();
  });

  it("states the pen name by default for a claimed writer (W3)", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("as moth light.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "signing as moth light. change signing." })).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("states anonymous by default without a claimed pen name (W3)", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ me: makeMe({ claimed: false }), threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.getByText("anonymous.")).toBeTruthy();
  });

  it("restates signing in words when the choice changes", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.click(screen.getByRole("button", { name: /change signing/ }));

    expect(screen.getByText("anonymous.")).toBeTruthy();
    expect(screen.queryByText("as moth light.")).toBeNull();
  });
});

describe("drafts that rest (stitch composer)", () => {
  it("reopens on the resting words and signing; clear. empties them and undo. restores them (W6)", async () => {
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
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(screen.getByText("as moth light.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "clear." }));

    expect(box.value).toBe("");
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "t1" });
    expect(await screen.findByText("cleared.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "undo." }));
    expect(box.value).toBe("kept words");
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

describe("preview in the thread. (stitch composer)", () => {
  it("shows the stitch typeset in the thread, then returns to editing intact", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    await user.type(screen.getByPlaceholderText("continue the thread..."), "the tide turns tonight");
    await user.click(screen.getByRole("button", { name: "preview in the thread." }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    expect(screen.getByText("the tide turns tonight")).toBeTruthy();
    expect(screen.getByText("the ferry was late again")).toBeTruthy();
    expect(screen.queryByPlaceholderText("continue the thread...")).toBeNull();

    await user.click(screen.getByRole("button", { name: "preview in the thread." }));

    const box = (await screen.findByPlaceholderText("continue the thread...")) as HTMLTextAreaElement;
    expect(box.value).toBe("the tide turns tonight");
  });

  it("hides preview in the thread. while there is nothing to preview (F12), then shows it with the first word", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.queryByRole("button", { name: "preview in the thread." })).toBeNull();
    expect(screen.getByPlaceholderText("continue the thread...")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("continue the thread..."), "a word");
    expect(screen.getByRole("button", { name: "preview in the thread." })).toBeTruthy();
  });
});

describe("seed gloss in the stitch composer", () => {
  it("tapping the seed offer inserts the word; the gloss stays on the new-thread surface", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ threads: [thread], seedGloss: "a sheltered place where ships moor" }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "the wall");
    await user.click(screen.getByRole("button", { name: `seed: ${SEED}.` }));

    expect(box.value).toBe(`the wall ${SEED}`);
    expect(screen.queryByText("harbour — a sheltered place where ships moor.")).toBeNull();
  });
});

describe("new-thread summary, draft and read back", () => {
  it("the chips row states form, title and signing, and tracks changes", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    expect(await screen.findByRole("button", { name: "form: fragment. change the form." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^title/ })).toBeNull();
    expect(screen.getByRole("button", { name: "signing as moth light. change signing." })).toBeTruthy();

    await openSigningField(user);
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    expect(screen.getByText("signing as moth light.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "signing as moth light. hide signing." })).toBeTruthy();

    await openTitleField(user);
    await user.type(screen.getByPlaceholderText("up to 6 words"), "kept title");
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("kept title");
    /* Signing stays open: the title field no longer takes its place (W7). */
    expect(screen.getByRole("button", { name: "signing as moth light. hide signing." })).toBeTruthy();
  });

  it("each chip opens only its own field, filled values riding the chips", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await screen.findByRole("button", { name: "tags, none yet. add tags." });

    await openTitleField(user);
    expect(screen.getByPlaceholderText("up to 6 words")).toBeTruthy();
    await user.type(screen.getByPlaceholderText("up to 6 words"), "night shift");
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("night shift");

    /* The title field always stands (W7), even with the tags field open. */
    await openTagsField(user);
    expect(screen.getByPlaceholderText("up to 6 words")).toBeTruthy();
    expect(screen.getByText("title (optional).")).toBeTruthy();
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("night shift");
    await user.type(screen.getByRole("combobox", { name: "tags" }), "harbour{Enter}");
    expect(screen.getByRole("button", { name: "tags: #harbour. hide." })).toBeTruthy();

    /* Tapping the open chip again tucks its field back under the row. */
    await user.click(screen.getByRole("button", { name: "tags: #harbour. hide." }));
    expect(screen.queryByRole("combobox", { name: "tags" })).toBeNull();
    expect(screen.getByRole("button", { name: "tags: #harbour. change." })).toBeTruthy();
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
    /* F-15/F-24 + audit N7: a 3-row floor (near-parity with the pinned
       daily-line surface), and a focus state stronger than a hairline shift. */
    const box = screen.getByPlaceholderText("begin the thread...") as HTMLTextAreaElement;
    expect(box.getAttribute("rows")).toBe("3");
    expect(box.className).toContain("focus:placeholder:text-ink");
    /* The bordered wrapper firms on focus-within (the float mirror
       wraps the textarea inside it since wave 2b). */
    expect(box.closest(".border-b")?.className).toContain("focus-within:border-ink");
  });

  it("reopens on the resting opening draft; clear. empties it and undo. restores it (W6)", async () => {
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
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(screen.getByRole("button", { name: "form: poem. change the form." })).toBeTruthy();
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("kept title");
    expect(screen.getByRole("button", { name: "signing as moth light. change signing." })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "clear." }));

    expect(box.value).toBe("");
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "form: fragment. change the form." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "signing as moth light. change signing." })).toBeTruthy();
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "new-thread" });
    expect(await screen.findByText("cleared.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "undo." }));
    expect(box.value).toBe("kept opening");
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("kept title");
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
    await user.click(screen.getByRole("button", { name: "preview in the thread." }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    expect(screen.getByText("an opening line")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "preview in the thread." }));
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
    await screen.findByRole("button", { name: "tags, none yet. add tags." });
    await openTagsField(user);
  }

  it("enter and comma commit chips, and the tags chip lists them", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await openSheetExpanded(user);

    const tagInput = screen.getByRole("combobox", { name: "tags" });
    await user.type(tagInput, "casa{Enter}");
    expect(screen.getAllByText("#casa")).toBeTruthy();
    expect((tagInput as HTMLInputElement).value).toBe("");

    await user.type(tagInput, "noche,");
    expect(screen.getAllByText("#noche")).toBeTruthy();

    expect(
      screen.getByRole("button", { name: "tags: #casa, #noche. hide." }),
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
    expect(screen.getAllByText("#casa")).toBeTruthy();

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
    expect(screen.getAllByText("#harbour")).toBeTruthy();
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

    expect(screen.getAllByText("#harbour wall")).toBeTruthy();
  });

  it("detection follows the opening until the writer picks a language", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.type(box, spanishOpening);

    expect(screen.getByRole("button", { name: "language: spanish. change." })).toBeTruthy();

    /* Detection keeps following the words while nothing is picked. */
    await user.clear(box);
    await user.type(box, englishOpening);
    expect(screen.getByRole("button", { name: "language: english. change." })).toBeTruthy();

    await openLanguageField(user);
    const trigger = await screen.findByRole("combobox", { name: "language" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "french" }));
    expect(screen.getByRole("button", { name: "language: french. hide." })).toBeTruthy();

    /* The pick holds even as the words change language again. */
    await user.clear(box);
    await user.type(box, spanishOpening);
    expect(screen.getByRole("button", { name: "language: french. hide." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "language: spanish. hide." })).toBeNull();
    /* ~700 typed characters through userEvent: explicit budget. */
  }, 20_000);

  it("publishes the tags and the effective language", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await openTagsField(user);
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
    await openTagsField(user);
    await user.type(screen.getByRole("combobox", { name: "tags" }), "casa{Enter}");
    await openLanguageField(user);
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
      await screen.findByRole("button", { name: "tags: #casa. change." }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "language: spanish. change." })).toBeTruthy();

    await openTagsField(user);
    expect(screen.getAllByText("#casa")).toBeTruthy();
    expect(screen.getByRole("button", { name: "language: spanish. change." })).toBeTruthy();
  });

  it("flows#6: the language chip carries the detected language as the words change", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    await user.type(box, spanishOpening);
    expect(
      screen.getByRole("button", { name: "language: spanish. change." }),
    ).toBeTruthy();

    await user.clear(box);
    await user.type(box, englishOpening);
    expect(
      screen.getByRole("button", { name: "language: english. change." }),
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
    await openTagsField(user);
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
    await openTagsField(user);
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

  it("F-03: a resting draft keeps pending tag text as typed while the field is open — no partial commit", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);
    await user.click(screen.getByRole("button", { name: "start a thread" }));

    await user.type(
      await screen.findByPlaceholderText("begin the thread..."),
      "the ferry leaves before dawn and the gulls settle on the railing",
    );
    await openTagsField(user);
    const tagInput = screen.getByRole("combobox", { name: "tags" }) as HTMLInputElement;
    await user.type(tagInput, "har");

    /* The pause lets the autosave run: the partial word rests in the
       draft's tagInput, the field keeps it, and no chip is committed. */
    await waitFor(
      () => {
        expect(client.saveDraft).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "new-thread", tagInput: "har" }),
        );
      },
      { timeout: 3000 },
    );
    expect(tagInput.value).toBe("har");
    expect(screen.getByRole("button", { name: "tags, none yet. hide." })).toBeTruthy();

    /* Typing on to a whole tag and pressing Enter still commits it. */
    await user.type(tagInput, "bour{Enter}");
    expect(screen.getByRole("button", { name: "tags: #harbour. hide." })).toBeTruthy();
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
    await openTagsField(user);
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
    await openTagsField(user);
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
    await openTitleField(user);
    await user.click(screen.getByPlaceholderText("up to 6 words"));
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
    /* A sheet of its own after the publish settles — never inside the toast,
       and never timed over the landed stitch (F16): it waits for the
       writer's next interaction. */
    const toastEl = await screen.findByText(/^stitched\. \d+ words? left today\.$/);
    expect(toastEl.textContent).not.toContain("hand mark");
    expect(screen.queryByText(offerTitle)).toBeNull();
    fireEvent.pointerDown(window);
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
    expect(await screen.findByText(/^stitched\. \d+ words? left today\.$/)).toBeTruthy();
    fireEvent.pointerDown(window);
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

  it("lands a signed-out reader on the composer, asking for a pen name only at publish", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(
      await screen.findByText("reading needs no account. writing asks for a pen name at publish."),
    ).toBeTruthy();
    const box = screen.getByPlaceholderText("continue the thread...");
    expect(screen.queryByLabelText("pen name")).toBeNull();

    // Typing never asks (D-17): the ask rides the publish tap.
    await user.type(box, "hello");
    expect(screen.queryByLabelText("pen name")).toBeNull();
    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(await screen.findByLabelText("pen name")).toBeTruthy();
  });

  it("without ?next, a signed-out reader composes freely toward the publish gate", async () => {
    window.history.pushState({}, "", "/t/thread-1");
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    expect(screen.queryByText(/sign in to add a stitch/)).toBeNull();
    expect(screen.getByPlaceholderText("continue the thread...")).toBeTruthy();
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
    /* An explicit choice either way (named by default here): flip to
       anonymous and back so the choice is the writer's own. */
    await user.click(screen.getByRole("button", { name: /change signing/ }));
    await user.click(screen.getByRole("button", { name: /change signing/ }));
    await waitFor(() => {
      expect(client.saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stitch", threadId: "t1", text: "words meant for thread one" }),
      );
    });

    view.rerender(
      <StitchedProvider client={client}>
        <Toaster>
          <SignInDialog open={false} onOpenChange={() => {}} />
          <StitchComposer thread={t2} />
        </Toaster>
      </StitchedProvider>,
    );

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    expect(box.value).toBe("resting in the second thread");
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(screen.getByText("as moth light.")).toBeTruthy();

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
    expect(screen.queryByText(/kept aside/)).toBeNull();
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
    expect(screen.queryByText(/kept aside/)).toBeNull();
    expect(screen.getByRole("button", { name: "form: poem. change the form." })).toBeTruthy();
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("late title");
    expect(screen.getByRole("button", { name: "signing as moth light. change signing." })).toBeTruthy();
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
    await openSigningField(user);
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await user.type(await screen.findByPlaceholderText("begin the thread..."), "an opening signed in my name");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    expect(client.openThread).toHaveBeenCalledWith(
      expect.objectContaining({ signature: "named", text: "an opening signed in my name" }),
    );
    /* F16: the offer waits for the next interaction, not a timer. */
    expect(await screen.findByText(/^thread opened\. others can stitch to it now\./)).toBeTruthy();
    expect(screen.queryByText("a hand mark, if you like.")).toBeNull();
    fireEvent.pointerDown(window);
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

    /* F16: picked up on the writer's next interaction, not on a timer. */
    expect(screen.queryByText("a hand mark, if you like.")).toBeNull();
    fireEvent.pointerDown(window);
    expect(await screen.findByText("a hand mark, if you like.", {}, { timeout: 3000 })).toBeTruthy();
    window.sessionStorage.removeItem("st-hand-offer-pending");
  });

  it("code#13: after publishing, the next sheet resets to fragment with no title, signing as last time", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState());
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    await openFormField(user);
    await user.click(screen.getByRole("radio", { name: "poem" }));
    await openTitleField(user);
    await user.type(screen.getByPlaceholderText("up to 6 words"), "last train north");
    await openSigningField(user);
    await user.click(screen.getByRole("radio", { name: "moth light" }));
    await user.type(screen.getByPlaceholderText("begin the thread..."), "the signal failed north of the river");
    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(await screen.findByText(/^thread opened\. others can stitch to it now\./)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    expect(await screen.findByRole("button", { name: "form: fragment. change the form." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^title/ })).toBeNull();
    expect(screen.getByRole("button", { name: "signing as moth light, as last time. change signing." })).toBeTruthy();
    await openFormField(user);
    expect(screen.getByRole("radio", { name: "fragment" }).getAttribute("aria-checked")).toBe("true");
    await openSigningField(user);
    expect(screen.getByRole("radio", { name: "moth light" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("signing as moth light, as last time.")).toBeTruthy();
    await openTitleField(user);
    expect((screen.getByPlaceholderText("up to 6 words") as HTMLInputElement).value).toBe("");
    expect((screen.getByPlaceholderText("begin the thread...") as HTMLTextAreaElement).value).toBe("");
  });
});

describe("findings regression (code#3 stranded draft, flows#1 knotted invite)", () => {
  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("code#3: a knotted thread shows its resting draft read-only with clear., and clear. lets it go", async () => {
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

    await user.click(screen.getByRole("button", { name: "clear." }));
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
    await user.click(screen.getByRole("button", { name: "clear." }));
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
    await user.click(screen.getByRole("button", { name: "preview in the thread." }));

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
    await user.click(screen.getByRole("button", { name: "preview in the thread." }));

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
    expect(await screen.findByText("your words could not be saved.", {}, { timeout: 3000 })).toBeTruthy();

    /* The toaster renders each toast at most twice (visual + announcer);
       a second failure must not toast again, or the count would pass 2. */
    await user.type(screen.getByPlaceholderText("continue the thread..."), " and more");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.getAllByText("your words could not be saved.").length).toBeLessThanOrEqual(2);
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

  it("code#12: typing never asks; cancelling the publish-time ask rests the draft", async () => {
    const user = userEvent.setup();
    window.history.pushState({}, "", "/t/t1?next");
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ me: null, threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);
    const box = await screen.findByPlaceholderText("continue the thread...");

    await user.type(box, "hello");
    expect(screen.queryByLabelText("pen name")).toBeNull();

    await user.click(screen.getByRole("button", { name: "add a stitch" }));
    expect(await screen.findByLabelText("pen name")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "cancel", hidden: true }));
    await waitFor(() => expect(screen.queryByLabelText("pen name")).toBeNull());

    // The words rest (autosaved signed-out) and typing still never asks.
    await waitFor(() =>
      expect(client.saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stitch", text: "hello" }),
      ),
    );
    await user.type(box, " again");
    expect(screen.queryByLabelText("pen name")).toBeNull();
    expect(client.addStitch).not.toHaveBeenCalled();
  });

  it("code#12: the invited composer shows no kept-aside row for a resting draft (W6)", async () => {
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
    expect(screen.queryAllByText(/kept aside/)).toHaveLength(0);
    expect(screen.getByRole("button", { name: "clear." })).toBeTruthy();
  });

  it("F13: the signing toggle shares the footer row, counts after it", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(
      makeState({ me: makeMe({ lastSignature: "named" }), threads: [thread] }),
    );
    renderWith(client, <StitchComposer thread={thread} />);

    const toggle = screen.getByRole("button", { name: "signing as moth light, as last time. change signing." });
    const counts = screen.getByText(/0 \/ 50 words/);
    /* One footer row: signing toggle at the left, then the counts and
       publish — no statement line of its own. */
    expect(toggle.parentElement?.contains(counts)).toBe(true);
    expect(toggle.compareDocumentPosition(counts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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

  it("sets the head inline as the first sentence, uneditable and uncounted, and publishes with its id (W8)", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    const box = await screen.findByRole("textbox", { name: "opening stitch" });

    /* The head stands inline in the writing surface: no label, no
       quotes, not editable, and never part of the draft text. */
    const head = document.querySelector("[data-daily-line-head-inline]");
    expect(head).not.toBeNull();
    expect(head?.textContent).toContain(LINE.text);
    expect(head?.getAttribute("contenteditable")).toBe("false");
    expect(screen.queryByText("today's line.")).toBeNull();
    expect(box.textContent).toBe("");
    /* Order: the seed row, then the head flowing into the editable draft. */
    const seedWord = screen.getByText(SEED);
    const headNode = head as unknown as Node;
    expect(seedWord.compareDocumentPosition(headNode) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(headNode.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    /* The surface is described by the pinned head, beside its counts. */
    expect((box.getAttribute("aria-describedby") ?? "").split(" ").length).toBeGreaterThan(1);

    await user.type(box, "we waited");
    expect(box.textContent).toBe("we waited");
    /* Only the continuation counts: the head's six words spend nothing. */
    expect(screen.getByText("2/50")).toBeTruthy();
    expect(screen.getByText("98 left today")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(client.openThread).toHaveBeenCalledWith(expect.objectContaining({ dailyLineId: LINE.id, text: "we waited" }));
  });

  it("floats the writer's letters in the pinned-line sheet as they arrive (wave 2b)", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    const box = await screen.findByRole("textbox", { name: "opening stitch" });
    await user.type(box, "we waited");

    /* The draft's fresh graphemes ride in float spans inside the
       editable (the head itself is never floated or counted). */
    expect(box.textContent).toBe("we waited");
    const spans = [...box.querySelectorAll("[data-float-char]")].map((n) => n.textContent);
    expect(spans.length).toBeGreaterThan(0);
    expect(spans).toContain("d");
    /* Each floating char sits inside its word's nowrap wrapper, so a
       line break can never split the word in the editable either. */
    for (const span of box.querySelectorAll("[data-float-char]")) {
      const word = span.closest("[data-float-word]");
      expect(word).not.toBeNull();
      expect(word?.className).toContain("whitespace-nowrap");
    }
    expect([...box.querySelectorAll("[data-float-word]")].map((n) => n.textContent)).toContain("waited");
  });

  it("the share-first sheet copies only the line artifact, then closing lands in the thread", async () => {
    const user = userEvent.setup();
    const written: string[] = [];
    stubClipboard(async (text) => {
      written.push(text);
    });
    const { client, getState } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await openSigningField(user);
    await user.click(await screen.findByRole("radio", { name: "moth light" }));
    await user.type(await screen.findByRole("textbox", { name: "opening stitch" }), "we waited under the awning");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    /* The sheet offers the artifact first: no navigation has happened. */
    expect(await screen.findByText("you continued as moth light · fragment · still open")).toBeTruthy();
    expect(screen.getByText(HEAD_QUOTED)).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "copy" }));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toContain(HEAD_QUOTED);
    expect(written[0]).toContain("you continued as moth light · fragment · still open");
    const openedId = getState().threads.find((thread) =>
      thread.stitches.some((stitch) => stitch.text === "we waited under the awning"),
    )?.id;
    expect(openedId).toBeTruthy();
    expect(written[0]).toContain(`/t/${openedId}`);
    /* No stitch words travel in the artifact — not even the writer's own. */
    expect(written[0]).not.toContain("we waited under the awning");
    expect(await screen.findByText("copied.")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "close" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/t/${openedId}`));
  });

  it("a failed copy is stated in words, the sheet stays, and nothing navigates", async () => {
    const user = userEvent.setup();
    stubClipboard(async () => {
      throw new Error("denied");
    });
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await user.type(await screen.findByRole("textbox", { name: "opening stitch" }), "we waited");
    await user.click(screen.getByRole("button", { name: "open thread" }));
    expect(await screen.findByText("you continued as moth light · fragment · still open")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "copy" }));
    expect(await screen.findByText("couldn't copy the text. try again.")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByText("you continued as moth light · fragment · still open")).toBeTruthy();
  });

  it("the ordinary sheet pins nothing, publishes without the line id, and navigates at once", async () => {
    const user = userEvent.setup();
    const { client, getState } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <NewThreadButton variant="header" />);

    await user.click(screen.getByRole("button", { name: "start a thread" }));
    const box = (await screen.findByPlaceholderText("begin the thread...")) as HTMLTextAreaElement;
    expect(screen.queryByText("today's line.")).toBeNull();
    expect(screen.queryByText(HEAD_QUOTED)).toBeNull();

    await user.type(box, "an ordinary opening");
    await user.click(screen.getByRole("button", { name: "open thread" }));

    const calls = (client.openThread as unknown as { mock: { calls: [{ dailyLineId?: string }][][] } }).mock.calls;
    expect(calls[0][0]).not.toHaveProperty("dailyLineId");
    const openedId = getState().threads.find((thread) =>
      thread.stitches.some((stitch) => stitch.text === "an ordinary opening"),
    )?.id;
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/t/${openedId}`));
    expect(screen.queryByText("you continued · fragment · still open")).toBeNull();
  });

  it("a resting line draft pins any entry point and saves its id; signing waits behind its chip", async () => {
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
    const box = await screen.findByRole("textbox", { name: "opening stitch" });
    expect(document.querySelector("[data-daily-line-head-inline]")?.textContent).toContain(LINE.text);
    expect(box.textContent).toBe("resting words here");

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
    const box = await screen.findByRole("textbox", { name: "opening stitch" });
    expect(box.textContent).toBe("yesterday words");
    /* Today's line is pinned by the entry, so the stale draft id changes
       nothing about which head shows; publishing revalidates to today. */
    expect(document.querySelector("[data-daily-line-head-inline]")?.textContent).toContain(LINE.text);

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

  it("preview in the thread typesets the head above the draft, then returns to editing intact", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await user.type(await screen.findByRole("textbox", { name: "opening stitch" }), "we waited under the awning");
    await user.click(screen.getByRole("button", { name: "preview in the thread." }));

    expect(await screen.findByText("once added, a stitch stays. short is fine.")).toBeTruthy();
    const head = screen.getByText(HEAD_QUOTED);
    const draft = screen.getByText("we waited under the awning");
    expect(head.compareDocumentPosition(draft) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "preview in the thread." }));
    const box = await screen.findByRole("textbox", { name: "opening stitch" });
    expect(box.textContent).toBe("we waited under the awning");
  });

  it("renders nothing with no line today, and a signed-out reader still opens the pinned sheet", async () => {
    const user = userEvent.setup();
    const noLine = makeFakeClient(makeState({ dailyLine: null }));
    renderWith(noLine.client, <DailyLineButton />);
    expect(screen.queryByRole("button", { name: "continue it." })).toBeNull();
    cleanup();

    const signedOut = makeFakeClient(makeState({ me: null, dailyLine: LINE }));
    renderWith(signedOut.client, <DailyLineButton />);
    await user.click(screen.getByRole("button", { name: "continue it." }));
    /* Write-first (plan 15): the sheet opens signed out with the head
       pinned; the gate asks for a pen name only at publish, and the
       held draft keeps the line id (see the gates suite). */
    expect(await screen.findByRole("textbox", { name: "opening stitch" })).toBeTruthy();
    expect(document.querySelector("[data-daily-line-head-inline]")?.textContent).toContain(LINE.text);
    expect(screen.queryByText("Sign in dialog")).toBeNull();
  });

  it("a signed-out line opening held by the gate resumes on the line after the claim", async () => {
    const user = userEvent.setup();
    const { client } = makeFakeClient(makeState({ me: null, dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    await user.type(
      await screen.findByRole("textbox", { name: "opening stitch" }),
      "we waited under the awning",
    );
    await user.click(screen.getByRole("button", { name: "open thread" }));
    /* The write-first gate holds the publish: nothing is sent yet. */
    expect(client.openThread).not.toHaveBeenCalled();

    const nameInput = await screen.findByLabelText("pen name");
    fireEvent.change(nameInput, { target: { value: "wren" } });
    await user.click(screen.getByRole("button", { name: "sign in", hidden: true }));

    await waitFor(() =>
      expect(client.openThread).toHaveBeenCalledWith(
        expect.objectContaining({ dailyLineId: LINE.id, text: "we waited under the awning" }),
      ),
    );
    /* Resumed as a line thread: the share-first sheet offers the artifact. */
    expect(await screen.findByText("you continued · fragment · still open")).toBeTruthy();
  });
});

describe("wave 2 compose rulings (W3/W4/W6/W8)", () => {
  it("W4: the signing toggle is a quiet text button hugging its words, not the row", () => {
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const toggle = screen.getByRole("button", { name: /change signing/ });
    expect(toggle.className).toContain("inline-flex");
    expect(toggle.className).toContain("px-0");
    expect(toggle.className).not.toContain("w-full");
  });

  it("W6: clear. stands only while there are words, then empties without asking", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    /* Empty: no clear standing there at all. */
    expect(screen.queryByRole("button", { name: "clear." })).toBeNull();

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "some words");
    await user.click(screen.getByRole("button", { name: "clear." }));

    expect(box.value).toBe("");
    expect(client.discardDraft).toHaveBeenCalledWith({ kind: "stitch", threadId: "t1" });
    expect(screen.queryByRole("button", { name: "clear." })).toBeNull();
  });

  it("W8: use seed washes the seed word briefly in the stitch composer", async () => {
    const user = userEvent.setup();
    const thread = makeThread();
    const { client } = makeFakeClient(makeState({ threads: [thread] }));
    renderWith(client, <StitchComposer thread={thread} />);

    const box = screen.getByPlaceholderText("continue the thread...") as HTMLTextAreaElement;
    await user.type(box, "the wall");
    await user.click(screen.getByRole("button", { name: `seed: ${SEED}.` }));

    expect(box.value).toBe(`the wall ${SEED}`);
    expect(document.querySelector("[data-seed-flash]")).not.toBeNull();
  });

  it("W8: on the line surface the inserted seed itself is washed, then unwrapped", async () => {
    const user = userEvent.setup();
    const LINE = { id: "en-017", text: "the ferry was late again, and", date: "2026-12-11", lang: "en" };
    const { client } = makeFakeClient(makeState({ dailyLine: LINE }));
    renderWith(client, <DailyLineButton />);

    await user.click(screen.getByRole("button", { name: "continue it." }));
    const box = await screen.findByRole("textbox", { name: "opening stitch" });

    await user.click(screen.getByRole("button", { name: "use seed" }));
    await nextFrame();

    expect(box.textContent).toContain(SEED);
    const mark = document.querySelector("mark[data-seed-highlight]");
    expect(mark?.textContent).toBe(SEED);
  });
});
