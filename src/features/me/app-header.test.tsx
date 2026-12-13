import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { ClientState, Me, Notification, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import { SoundProvider, Toaster } from "@/ui";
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
    claimed: true,
    spoolByUnit: { word: 23, char: 0 },
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeThread(overrides: Partial<Thread> = {}): Thread {
  const base: Thread = {
    id: "t1",
    form: "story",
    title: "Harbour lights",
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-12-10T09:00:00",
    knottedAt: null,
    keptByMe: false,
    stitches: [
      {
        id: "s1",
        threadId: "t1",
        parentStitchId: null,
        hand: "h1",
        signature: "named",
        penName: "late_ferry",
        isMine: true,
        text: "The ferry was late again.",
        createdAt: "2026-12-10T09:00:00",
      },
    ],
    strands: [],
    ...overrides,
  };
  const stitches = base.stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: overrides.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
  };
}

function makeClient(initial: ClientState) {
  // Plan 14b step 2: the shared fake harness (was hand-rolled with
  // mutating signOut/markNotificationsRead — the harness mutations
  // do the same work, wrapped here as spies).
  const client = makeFakeStitchedClient(initial);
  const baseSignOut = client.signOut;
  client.signOut = vi.fn(async () => {
    await baseSignOut();
  });
  const baseMarkRead = client.markNotificationsRead;
  client.markNotificationsRead = vi.fn(async () => {
    await baseMarkRead();
  });
  client.getMyStats = vi.fn(async () => ({
    threadsStitched: 0,
    keptCount: 0,
    anonymousStitches: 0,
    namedStitches: 0,
  }));
  return client;
}

function renderHeader(client: StitchedClient) {
  return render(
    <StitchedProvider client={client}>
      <SoundProvider>
        <Toaster>
          <AppHeader />
        </Toaster>
      </SoundProvider>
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
    readLanguages: [],
    ...overrides,
  };
}

describe("AppHeader words left", () => {
  it("shows the words left today as a spool meter for a signed-in user", async () => {
    renderHeader(makeClient(baseState()));
    const meter = screen.getByRole("meter", { name: "words left today" });
    expect(meter.getAttribute("aria-valuenow")).toBe("77");
    expect(meter.getAttribute("aria-valuemin")).toBe("0");
    expect(meter.getAttribute("aria-valuemax")).toBe("100");
    expect(meter.getAttribute("aria-valuetext")).toBe("77 words left today");
    expect(meter.textContent).toContain("77");
    /* Below sm the spool shows its number only (one-line wordmark,
       2026-12-12); the button's name and the popover carry the unit. The
       desktop meter carries its caption; tapping explains it (no hover). */
    expect(screen.getByRole("button", { name: /your spool/ }).querySelector("span.sm\\:hidden")?.textContent).toBe("77");
    expect(screen.getByText("words left")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /your spool/ }));
    expect(await screen.findByText(/77 words left today\. a new spool/)).toBeTruthy();
    expect(screen.getByText("Stitched Thoughts")).toBeTruthy();
  });

  it("reads one word left with a singular unit", async () => {
    renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 99 }) })));
    const meter = screen.getByRole("meter", { name: "words left today" });
    expect(meter.getAttribute("aria-valuetext")).toBe("1 word left today");
    expect(meter.textContent).toContain("1");
    expect(screen.getByRole("button", { name: "your spool. 1 word left today." })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /your spool/ }));
    expect(await screen.findByText(/1 word left today\. a new spool/)).toBeTruthy();
  });

  it("reads zero and turns faint when the spool is spent", () => {
    renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 100 }) })));
    const meter = screen.getByRole("meter", { name: "words left today" });
    expect(meter.getAttribute("aria-valuenow")).toBe("0");
    expect(meter.getAttribute("aria-valuetext")).toBe("0 words left today");
    expect(meter.textContent).toContain("0");
    expect(meter.className).toContain("text-ink-faint");
    expect(screen.getByRole("button", { name: "your spool. 0 words left today." })).toBeTruthy();
  });

  it("has no write button in the header", () => {
    renderHeader(makeClient(baseState()));
    expect(screen.queryByRole("button", { name: /write/i })).toBeNull();
    expect(screen.queryByText("write")).toBeNull();
  });

  it("orders the meter, bell and pen name left to right", () => {
    renderHeader(makeClient(baseState()));
    const meter = screen.getByRole("meter", { name: "words left today" });
    const bell = screen.getByRole("button", { name: /notifications/ });
    const penName = screen.getByRole("button", { name: "late_ferry" });
    expect(meter.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bell.compareDocumentPosition(penName) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    await waitFor(() => expect(container.querySelector(".bg-seal")).toBeNull());
  });

  it("marks all notifications read when the popover opens and links the whole row to the new stitch", async () => {
    const quotedThread = makeThread({
      stitches: [
        {
          id: "s1",
          threadId: "t1",
          parentStitchId: null,
          hand: "h1",
          signature: "named",
          penName: "late_ferry",
          isMine: true,
          text: "The ferry was late again.",
          createdAt: "2026-12-10T09:00:00",
        },
        {
          id: "s2",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h2",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "From the doorway I'd only watched the light do its work.",
          createdAt: "2026-12-11T10:00:00",
        },
      ],
    });
    const quoted: Notification = { ...unread, penName: "moth", stitchId: "s2" };
    const client = makeClient(baseState({ threads: [quotedThread], notifications: [quoted] }));
    renderHeader(client);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));

    expect(client.markNotificationsRead).toHaveBeenCalledTimes(1);
    const row = await screen.findByRole("link", {
      name: /moth continued:/,
      hidden: true,
    });
    /* Strands (ST3): the landing names the stitch's own strand end
       (?s=s2, the only strand here) beside #new. */
    expect(row.getAttribute("href")).toBe("/t/t1?s=s2#new");
    // The second hand's colour rules the row, and only the row links.
    expect(row.getAttribute("data-thread")).toBe("2");
    expect(row.className).toContain("border-thread");
    expect(screen.getAllByRole("link", { hidden: true }).filter((link) => link.getAttribute("href")?.startsWith("/t/t1"))).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "moth", hidden: true })).toBeNull();
    // Quote keeps the stitch's own casing, in serif italic, with relative time under it.
    const quote = row.querySelector(".font-serif.italic");
    expect(quote?.textContent).toBe(`"From the doorway I'd only watched..."`);
    expect(row.closest("li")?.textContent).toBe(
      `moth continued: "From the doorway I'd only watched..."Harbour lights2h ago`,
    );
  });

  it("never quotes a blocked hand: the row falls back to someone continued (code#4)", async () => {
    const blockedThread = makeThread({
      stitches: [
        {
          id: "s1",
          threadId: "t1",
          parentStitchId: null,
          hand: "h1",
          signature: "named",
          penName: "late_ferry",
          isMine: true,
          text: "The ferry was late again.",
          createdAt: "2026-12-10T09:00:00",
        },
        {
          id: "s2",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h2",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "Words from a hand I hid away quietly.",
          createdAt: "2026-12-11T10:00:00",
        },
      ],
    });
    const quoted: Notification = { ...unread, penName: "moth", stitchId: "s2" };
    const me = makeMe({ blockedHands: [{ threadId: "t1", hand: "h2" }] });
    renderHeader(makeClient(baseState({ me, threads: [blockedThread], notifications: [quoted] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));

    const row = await screen.findByRole("link", { name: /someone continued/, hidden: true });
    expect(row.closest("li")?.textContent).toContain("someone continued:");
    expect(row.closest("li")?.textContent).not.toContain("Words from a hand I hid");
    expect(row.closest("li")?.textContent).not.toContain("moth");
    expect(row.querySelector(".font-serif.italic")).toBeNull();
  });

  it("counts only visible hands on a knotted notice (code#4)", async () => {
    const knottedThread = makeThread({
      id: "t2",
      title: "Night train",
      knottedAt: "2026-12-11T08:00:00",
      stitches: [
        { id: "s1", threadId: "t2", parentStitchId: null, hand: "h1", signature: "named", penName: "moth", isMine: false, text: "We left at dawn.", createdAt: "2026-12-10T09:00:00" },
        { id: "s2", threadId: "t2", parentStitchId: "s1", hand: "h2", signature: "anonymous", penName: null, isMine: false, text: "The platform was empty.", createdAt: "2026-12-10T10:00:00" },
      ],
    });
    const knotted: Notification = {
      id: "n-blocked",
      kind: "knotted",
      threadId: "t2",
      penName: null,
      createdAt: "2026-12-11T08:00:00",
      read: true,
    };
    const me = makeMe({ blockedHands: [{ threadId: "t2", hand: "h2" }] });
    renderHeader(makeClient(baseState({ me, threads: [makeThread(), knottedThread], notifications: [knotted] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    const row = await screen.findByRole("link", { name: /Night train was knotted/, hidden: true });
    expect(row.closest("li")?.textContent).toBe("Night train was knotted. 1 hand.4h ago");
  });

  it("ends a cut bell quote with one ellipsis when the cut lands on a stop (flows#2)", async () => {
    const rainyThread = makeThread({
      stitches: [
        {
          id: "s1",
          threadId: "t1",
          parentStitchId: null,
          hand: "h1",
          signature: "named",
          penName: "late_ferry",
          isMine: true,
          text: "The ferry was late again.",
          createdAt: "2026-12-10T09:00:00",
        },
        {
          id: "s2",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h2",
          signature: "anonymous",
          penName: null,
          isMine: false,
          text: "Rain in the third act, unscripted. Then the lights failed twice, and nobody minded.",
          createdAt: "2026-12-11T10:00:00",
        },
      ],
    });
    const quoted: Notification = { ...unread, penName: null, stitchId: "s2" };
    renderHeader(makeClient(baseState({ threads: [rainyThread], notifications: [quoted] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    const row = await screen.findByRole("link", { name: /someone continued:/, hidden: true });
    const quote = row.querySelector(".font-serif.italic");
    expect(quote?.textContent).toBe(`"Rain in the third act, unscripted..."`);
    expect(row.closest("li")?.textContent).not.toContain("....");
  });

  it("lands an invitation in the composer as one whole-row link", async () => {
    const invited: Notification = { ...unread, id: "n-invited", kind: "invited", penName: "moth" };
    renderHeader(makeClient(baseState({ notifications: [invited] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    const row = await screen.findByRole("link", { name: /invited you to add a stitch/, hidden: true });
    expect(row.getAttribute("href")).toBe("/t/t1#" + "add");
    expect(row.closest("li")?.textContent).toBe(
      "moth invited you to add a stitchHarbour lights2h ago",
    );
    expect(screen.queryByRole("link", { name: "moth", hidden: true })).toBeNull();
  });

  it("names an anonymous stitcher as someone continued, quoting only a recorded stitch (F16)", async () => {
    const anonymous: Notification = { ...unread, id: "n2", penName: null };
    renderHeader(makeClient(baseState({ notifications: [anonymous] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    const row = await screen.findByRole("link", { name: /someone continued:/, hidden: true });
    expect(row.getAttribute("href")).toBe("/t/t1#new");
    // No recorded stitchId: no quote is guessed (privacy F16).
    expect(row.closest("li")?.textContent).toBe(
      `someone continued: Harbour lights2h ago`,
    );
    expect(row.querySelector(".font-serif.italic")).toBeNull();
  });

  it("path-only copy: a sibling stitch started a strand, and the row lands on its strand (ST3)", async () => {
    const splitThread = makeThread({
      stitches: [
        {
          id: "s1",
          threadId: "t1",
          parentStitchId: null,
          hand: "h1",
          signature: "named",
          penName: "late_ferry",
          isMine: true,
          text: "The ferry was late again.",
          createdAt: "2026-12-10T09:00:00",
        },
        {
          id: "s2",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h2",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "From the doorway I'd only watched the light do its work.",
          createdAt: "2026-12-11T09:00:00",
        },
        {
          id: "s3",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h3",
          signature: "named",
          penName: "wren",
          isMine: false,
          text: "I took the other way around the harbour wall.",
          createdAt: "2026-12-11T10:00:00",
        },
      ],
    });
    const started: Notification = { ...unread, id: "n-split", penName: "wren", stitchId: "s3" };
    renderHeader(makeClient(baseState({ threads: [splitThread], notifications: [started] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));

    const row = await screen.findByRole("link", { name: /wren started a strand:/, hidden: true });
    expect(row.getAttribute("href")).toBe("/t/t1?s=s3#new");
    expect(row.closest("li")?.textContent).toContain("wren started a strand:");
    expect(row.closest("li")?.textContent).not.toContain("continued:");
  });

  it("path-only copy: the line's own next stitch still continued, landing on its strand end (ST3)", async () => {
    const splitThread = makeThread({
      stitches: [
        {
          id: "s1",
          threadId: "t1",
          parentStitchId: null,
          hand: "h1",
          signature: "named",
          penName: "late_ferry",
          isMine: true,
          text: "The ferry was late again.",
          createdAt: "2026-12-10T09:00:00",
        },
        {
          id: "s2",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h2",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "From the doorway I'd only watched the light do its work.",
          createdAt: "2026-12-11T09:00:00",
        },
        {
          id: "s3",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h3",
          signature: "named",
          penName: "wren",
          isMine: false,
          text: "I took the other way around the harbour wall.",
          createdAt: "2026-12-11T10:00:00",
        },
        {
          id: "s4",
          threadId: "t1",
          parentStitchId: "s3",
          hand: "h2",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "The light had moved by the time I reached the steps.",
          createdAt: "2026-12-11T11:00:00",
        },
      ],
    });
    /* s2 ends the original strand; the notice about it lands there even
       though the thread has since grown a second strand past s3. */
    const continued: Notification = { ...unread, id: "n-cont", penName: "moth", stitchId: "s2" };
    renderHeader(makeClient(baseState({ threads: [splitThread], notifications: [continued] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));

    const row = await screen.findByRole("link", { name: /moth continued:/, hidden: true });
    expect(row.getAttribute("href")).toBe("/t/t1?s=s2#new");
  });

  it("never credits a named writer with another hand's anonymous words (privacy F16)", async () => {
    const thread = makeThread({
      stitches: [
        {
          id: "s1",
          threadId: "t1",
          parentStitchId: null,
          hand: "h1",
          signature: "named",
          penName: "late_ferry",
          isMine: true,
          text: "The ferry was late again.",
          createdAt: "2026-12-10T09:00:00",
        },
        {
          id: "s2",
          threadId: "t1",
          parentStitchId: "s1",
          hand: "h2",
          signature: "named",
          penName: "moth",
          isMine: false,
          text: "moth own ordinary words about the quay",
          createdAt: "2026-12-11T09:00:00",
        },
        {
          id: "s3",
          threadId: "t1",
          parentStitchId: "s2",
          hand: "h3",
          signature: "anonymous",
          penName: null,
          isMine: false,
          text: "velvet secret lantern words drift tonight",
          createdAt: "2026-12-11T10:00:00",
        },
      ],
    });
    // A legacy notice with a pen name but no recorded stitch: the old
    // fallback quoted the latest stitch (the anonymous one) under
    // moth's name.
    const legacy: Notification = { ...unread, id: "n-legacy", penName: "moth" };
    renderHeader(makeClient(baseState({ threads: [thread], notifications: [legacy] })));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    const row = await screen.findByRole("link", { name: /someone continued:/, hidden: true });
    const text = row.closest("li")?.textContent ?? "";
    expect(text).not.toContain("velvet secret lantern");
    expect(text).not.toContain("moth");
    expect(row.querySelector(".font-serif.italic")).toBeNull();
  });

  it("reports a knotted thread with its hands", async () => {
    const knottedThread = makeThread({
      id: "t2",
      title: "Night train",
      knottedAt: "2026-12-11T08:00:00",
      stitches: [
        { id: "s1", threadId: "t2", parentStitchId: null, hand: "h1", signature: "named", penName: "moth", isMine: false, text: "We left at dawn.", createdAt: "2026-12-10T09:00:00" },
        { id: "s2", threadId: "t2", parentStitchId: "s1", hand: "h2", signature: "anonymous", penName: null, isMine: false, text: "The platform was empty.", createdAt: "2026-12-10T10:00:00" },
        { id: "s3", threadId: "t2", parentStitchId: "s2", hand: "h1", signature: "named", penName: "moth", isMine: false, text: "Then the whistle came.", createdAt: "2026-12-10T11:00:00" },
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
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    const row = await screen.findByRole("link", { name: /Night train was knotted/, hidden: true });
    expect(row.getAttribute("href")).toBe("/t/t2#new");
    expect(row.closest("li")?.textContent).toBe("Night train was knotted. 2 hands.4h ago");
  });

  it("lists notifications newest first, capped at 20, with a short untitled label", async () => {
    const untitled = makeThread({
      id: "t9",
      title: null,
      stitches: [
        {
          id: "s9",
          threadId: "t9",
          parentStitchId: null,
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
    await user.click(screen.getByRole("button", { name: /notifications/ }));

    // The notices carry no recorded stitchId, so no stitch is quoted
    // (privacy F16); the untitled thread's label still names it. The
    // newest notice is the first row.
    await waitFor(() => expect(document.querySelectorAll("li").length).toBe(20));
    const items = document.querySelectorAll("li");
    const row = items[0]?.querySelector("a");
    expect(row?.getAttribute("href")).toBe("/t/t9#new");
    expect(items[0]?.textContent).toContain("one two three four five...");
    expect(items[0]?.textContent).toContain("1h ago");
    expect(items[0]?.querySelector(".font-serif.italic")).toBeNull();
  });

  it("shows nothing yet when there are no notifications", async () => {
    renderHeader(makeClient(baseState()));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /notifications/ }));
    expect(
      await screen.findByText("nothing yet. stitches, knots, and invites land here."),
    ).toBeTruthy();
  });
});

describe("AppHeader seal where you are", () => {
  it("shows the vermilion seal dot beside the spool once today is kept", () => {
    renderHeader(makeClient(baseState({ me: makeMe({ keptDates: ["2026-12-11"] }) })));
    const seal = screen.getByRole("img", { name: "today is kept." });
    expect(seal.className).toContain("bg-seal");
    expect(seal.className).toContain("size-2");
    expect(seal.className).toContain("rounded-full");
    const meter = screen.getByRole("meter", { name: "words left today" });
    const bell = screen.getByRole("button", { name: /notifications/ });
    expect(meter.compareDocumentPosition(seal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seal.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows one vermilion mark in the header: the seal stands, the bell dot goes ink (code#14, UXME-07)", () => {
    const unreadNotice: Notification = {
      id: "n-seal",
      kind: "stitched",
      threadId: "t1",
      penName: "moth",
      createdAt: "2026-12-11T10:00:00",
      read: false,
    };
    const { container } = renderHeader(
      makeClient(
        baseState({
          me: makeMe({ keptDates: ["2026-12-11"] }),
          notifications: [unreadNotice],
        }),
      ),
    );
    const marks = container.querySelectorAll(".bg-seal");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.className).toContain("size-2");
    /* Unread stays glanceable beside the seal as an ink dot on the bell. */
    const bell = screen.getByRole("button", { name: "notifications, 1 unread" });
    expect(bell.querySelector("span.bg-ink")).toBeTruthy();
    // The unread count still reaches the reader through the label.
    expect(screen.getByRole("button", { name: "notifications, 1 unread" })).toBeTruthy();
  });

  it("shows no seal before the first stitch of the day, or once midnight has passed", () => {
    renderHeader(makeClient(baseState()));
    expect(screen.queryByRole("img", { name: "today is kept." })).toBeNull();

    cleanup();
    renderHeader(
      makeClient(
        baseState({
          me: makeMe({ keptDates: ["2026-12-10"] }),
          now: "2026-12-11T12:00:00",
        }),
      ),
    );
    expect(screen.queryByRole("img", { name: "today is kept." })).toBeNull();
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
    /* UXME-31: identity first, then anchors for the /me sections. */
    expect(screen.getAllByText("late_ferry").length).toBeGreaterThanOrEqual(2);
    expect((await screen.findByText("kept days")).closest("a")?.getAttribute("href")).toBe("/me#kept");
    expect((await screen.findByText("your hand")).closest("a")?.getAttribute("href")).toBe("/me#hand");
    /* W1: sound lives in the header bar, never inside the account
       menu — no sound choices here, and no "sound" heading at all. */
    expect(screen.queryByRole("menuitemradio", { name: "no sound." })).toBeNull();
    expect(screen.queryByRole("menuitemradio", { name: "sound and music." })).toBeNull();
    expect(screen.queryByText("sound")).toBeNull();

    await user.click(screen.getByText("sign out"));
    expect(client.signOut).toHaveBeenCalledTimes(1);
  });

  it("offers sign in when signed out and opens the dialog", async () => {
    renderHeader(makeClient(baseState({ me: null })));
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.queryByRole("button", { name: /notifications/ })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
  });
});

describe("AppHeader narrow-width structure", () => {
  it("keeps every header piece inside phone widths structurally", () => {
    renderHeader(makeClient(baseState()));
    const meter = screen.getByRole("meter", { name: "words left today" });
    /* The meter stays a reading; the spool button around it is the tab
       stop and the tap target (R7 popover). */
    expect(meter.tabIndex).toBe(-1);
    expect(screen.getByRole("button", { name: /your spool/ })).toBeTruthy();
    /* Below sm the number alone; at sm+ the meter shows. */
    expect(screen.getByRole("button", { name: /your spool/ }).querySelector("span.sm\\:hidden")?.textContent).toBe("77");
    expect(meter.className).toContain("hidden");
    expect(meter.className).toContain("sm:flex");
    /* From xs (360px) the header mirrors the column's left padding so
       the wordmark shares the text edge with the threads below; under
       360px it insets less so the one-line wordmark fits. */
    const bar = screen.getByText("Stitched Thoughts").parentElement;
    expect(bar?.className).toContain("pl-4");
    expect(bar?.className).toContain("xs:pl-10");
    expect(bar?.className).toContain("sm:pl-12");
    expect(bar?.className).toContain("wide:pl-6");
    /* Signed in at 320px the right padding steps down so the account
       button keeps breathing room instead of touching the edge (flows#7). */
    expect(bar?.className).toContain("pr-1");
    expect(bar?.className).toContain("sm:pr-6");
    /* The wordmark is always one line; it holds text-ui below sm
       (never meta size) and title size from sm up. */
    const wordmark = screen.getByText("Stitched Thoughts");
    expect(wordmark.className).toContain("whitespace-nowrap");
    expect(wordmark.className).not.toContain("flex-wrap");
    expect(wordmark.className).toContain("text-ui");
    expect(wordmark.className).not.toContain("text-meta");
    expect(wordmark.className).toContain("sm:text-title");
    /* The trigger is named by the pen name at every width; the name
       shows from sm, an account mark below it. */
    const accountTrigger = screen.getByRole("button", { name: "late_ferry" });
    const nameLabel = accountTrigger.querySelector("span");
    expect(nameLabel?.textContent).toBe("late_ferry");
    expect(nameLabel?.className).toContain("hidden");
    expect(nameLabel?.className).toContain("sm:inline");
    expect(accountTrigger.querySelector("svg")?.getAttribute("class")).toContain("sm:hidden");
    /* The sound control sits in the header bar at every width,
       signed in or out (W1): icon only below sm, short label at sm. */
    const soundButton = screen.getByRole("button", { name: "sound: no sound." });
    const shortLabel = soundButton.querySelector("span[aria-hidden]");
    expect(shortLabel?.textContent).toBe("sound off.");
    expect(shortLabel?.className).toContain("hidden");
    expect(shortLabel?.className).toContain("sm:inline");
  });

  it("names the unread count on the bell and labels the popover by its caption", async () => {
    const unread: Notification = {
      id: "n-structure",
      kind: "stitched",
      threadId: "t1",
      penName: "moth",
      createdAt: "2026-12-11T10:00:00",
      read: false,
    };
    renderHeader(makeClient(baseState({ notifications: [unread] })));
    const bell = screen.getByRole("button", { name: "notifications, 1 unread" });
    const user = userEvent.setup();
    await user.click(bell);
    const dialog = await screen.findByRole("dialog", { hidden: true });
    const labelId = dialog.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId ?? "")?.textContent).toBe("notifications");
  });

  it("chooses sound from the header control, never the account menu (W1)", async () => {
    renderHeader(makeClient(baseState()));
    const user = userEvent.setup();
    /* The account menu carries no sound choices of its own. */
    await user.click(screen.getByRole("button", { name: "late_ferry" }));
    const signOut = await screen.findByText("sign out");
    const accountMenu = signOut.closest('[role="menu"]') as HTMLElement;
    expect(accountMenu).toBeTruthy();
    expect(accountMenu.querySelector('[role="menuitemradio"]')).toBeNull();
    expect(accountMenu.textContent).not.toContain("sound effects.");
    await user.keyboard("{Escape}");

    /* The header chime opens the three-choice menu, current checked. */
    await user.click(screen.getByRole("button", { name: "sound: no sound." }));
    const effects = (await screen.findByText("sound effects.")).closest('[role="menuitemradio"]');
    expect(effects?.getAttribute("aria-checked")).toBe("false");
    expect(
      (await screen.findByText("no sound.")).closest('[role="menuitemradio"]')?.getAttribute("aria-checked"),
    ).toBe("true");
    await user.click(effects as HTMLElement);
    expect(screen.getByRole("button", { name: "sound: sound effects." })).toBeTruthy();
    /* The short header label follows the choice. */
    expect(screen.getByRole("button", { name: "sound: sound effects." }).textContent).toContain("sound.");
  });

  it("links to the languages section from the account menu", async () => {
    renderHeader(makeClient(baseState()));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "late_ferry" }));
    const item = await screen.findByText("languages i read");
    const link = item.closest("a") ?? (item as unknown as HTMLElement).closest("[href]");
    expect(link?.getAttribute("href")).toBe("/me#languages");
  });
});
