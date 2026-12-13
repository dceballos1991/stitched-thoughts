import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
  window.history.pushState({}, "", "/");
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
    const { container } = renderHeader(makeClient(baseState()));
    /* b2: the same spool is read twice in the DOM — the desktop bar
       meter inside the header and the phone thread row under it — and
       CSS shows exactly one per viewport (bar wrapper `hidden sm:block`,
       thread row `sm:hidden`). */
    const meters = screen.getAllByRole("meter", { name: "words left today" });
    expect(meters).toHaveLength(2);
    const header = container.querySelector("header");
    const barMeter = meters.find((meter) => header?.contains(meter));
    const threadMeter = meters.find((meter) => meter !== barMeter);
    expect(barMeter).toBeTruthy();
    expect(threadMeter).toBeTruthy();
    for (const meter of meters) {
      expect(meter.getAttribute("aria-valuenow")).toBe("77");
      expect(meter.getAttribute("aria-valuemin")).toBe("0");
      expect(meter.getAttribute("aria-valuemax")).toBe("100");
      expect(meter.getAttribute("aria-valuetext")).toBe("77 words left today");
      /* The meter stays a reading; the spool button around it is the
         tab stop and the tap target (R7 popover). */
      expect(meter.tabIndex).toBe(-1);
    }
    expect(barMeter?.textContent).toContain("77");
    /* The bar meter is the number and its track (no caption: the
       column has no room for it, and the popover explains); the thread
       row carries the count sentence with its period. */
    expect(screen.queryByText("words left")).toBeNull();
    expect(screen.getByText("77 words left.")).toBeTruthy();
    const spoolButtons = screen.getAllByRole("button", { name: /your spool/ });
    expect(spoolButtons).toHaveLength(2);
    const user = userEvent.setup();
    await user.click(spoolButtons[0] as HTMLElement);
    expect(await screen.findByText(/77 words left today\. a new spool/)).toBeTruthy();
    expect(screen.getByText("Stitched Thoughts")).toBeTruthy();
  });

  it("reads one word left with a singular unit", async () => {
    renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 99 }) })));
    const meters = screen.getAllByRole("meter", { name: "words left today" });
    expect(meters).toHaveLength(2);
    for (const meter of meters) {
      expect(meter.getAttribute("aria-valuetext")).toBe("1 word left today");
    }
    expect(screen.getByText("1 word left.")).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "your spool. 1 word left today." });
    expect(buttons).toHaveLength(2);
    const user = userEvent.setup();
    await user.click(buttons[0] as HTMLElement);
    expect(await screen.findByText(/1 word left today\. a new spool/)).toBeTruthy();
  });

  it("reads zero and turns faint when the spool is spent", () => {
    renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 100 }) })));
    const meters = screen.getAllByRole("meter", { name: "words left today" });
    expect(meters).toHaveLength(2);
    for (const meter of meters) {
      expect(meter.getAttribute("aria-valuenow")).toBe("0");
      expect(meter.getAttribute("aria-valuetext")).toBe("0 words left today");
      expect(meter.className).toContain("text-ink-faint");
    }
    expect(screen.getByText("0 words left.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "your spool. 0 words left today." })).toHaveLength(2);
  });

  it("has no write button in the header", () => {
    renderHeader(makeClient(baseState()));
    expect(screen.queryByRole("button", { name: /write/i })).toBeNull();
    expect(screen.queryByText("write")).toBeNull();
  });

  it("orders the meter, bell and pen name left to right", () => {
    const { container } = renderHeader(makeClient(baseState()));
    const header = container.querySelector("header");
    const barMeter = screen
      .getAllByRole("meter", { name: "words left today" })
      .find((meter) => header?.contains(meter));
    const bell = screen.getByRole("button", { name: /notifications/ });
    const penName = screen.getByRole("button", { name: "late_ferry" });
    expect(barMeter).toBeTruthy();
    expect((barMeter as HTMLElement).compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bell.compareDocumentPosition(penName) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    /* The thread row sits after the whole header in the DOM: it is the
       under-the-hairline row, never a bar item. */
    const threadMeter = screen
      .getAllByRole("meter", { name: "words left today" })
      .find((meter) => meter !== barMeter);
    expect((header as HTMLElement).compareDocumentPosition(threadMeter as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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

  it("shows the ink unread dot only while a notification is unread (seal means today only)", async () => {
    const client = makeClient(baseState({ notifications: [unread] }));
    renderHeader(client);
    const bell = screen.getByRole("button", { name: /notifications/ });
    const dot = bell.querySelector(".bg-ink");
    expect(dot).toBeTruthy();
    expect(dot?.className).toContain("size-1.5");
    expect(dot?.className).toContain("rounded-full");
    expect(bell.querySelector(".bg-seal")).toBeNull();

    const user = userEvent.setup();
    await user.click(bell);
    await waitFor(() => expect(bell.querySelector(".bg-ink")).toBeNull());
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
    // The rule breathes: rail-to-text matches the thread seam (0.75rem, 1.5rem from sm).
    expect(row.className).toContain("pl-3");
    expect(row.className).toContain("sm:pl-6");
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
    const { container } = renderHeader(makeClient(baseState({ me: makeMe({ keptDates: ["2026-12-11"] }) })));
    /* b2: two seal dots in the DOM — the desktop bar dot and the phone
       thread-row dot — one visible per viewport. */
    const seals = screen.getAllByRole("img", { name: "today is kept." });
    expect(seals).toHaveLength(2);
    const header = container.querySelector("header");
    const barSeal = seals.find((seal) => header?.contains(seal));
    const threadSeal = seals.find((seal) => seal !== barSeal);
    expect(barSeal).toBeTruthy();
    expect(threadSeal).toBeTruthy();
    for (const seal of seals) {
      expect(seal.className).toContain("bg-seal");
      expect(seal.className).toContain("size-2");
      expect(seal.className).toContain("rounded-full");
    }
    /* Desktop order is unchanged: meter, seal, bell. In the thread row
       the seal closes the line, after the meter. */
    const barMeter = screen
      .getAllByRole("meter", { name: "words left today" })
      .find((meter) => header?.contains(meter));
    const threadMeter = screen
      .getAllByRole("meter", { name: "words left today" })
      .find((meter) => meter !== barMeter);
    const bell = screen.getByRole("button", { name: /notifications/ });
    expect((barMeter as HTMLElement).compareDocumentPosition(barSeal as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((barSeal as HTMLElement).compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((threadMeter as HTMLElement).compareDocumentPosition(threadSeal as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
    /* Two seal dots exist in the DOM (bar and thread row) but their
       visibility classes are complementary — the bar dot is
       `hidden sm:block`, the thread row is `sm:hidden` — so exactly
       one vermilion mark shows per viewport. */
    const marks = container.querySelectorAll(".bg-seal");
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.className).toContain("size-2");
    }
    const barSeal = [...marks].find((mark) => mark.closest("header") !== null);
    const threadSeal = [...marks].find((mark) => mark.closest("header") === null);
    expect(barSeal?.className).toContain("hidden");
    expect(barSeal?.className).toContain("sm:block");
    expect(threadSeal?.closest("[data-spool-thread-line]")?.className).toContain("sm:hidden");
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
    /* Identity first: hand mark or initial, pen name, kept-days count. */
    expect(screen.getAllByText("late_ferry").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("no days kept yet.")).toBeTruthy();
    expect((await screen.findByText("word garden")).closest("a")?.getAttribute("href")).toBe("/garden");
    expect((await screen.findByText("settings")).closest("a")?.getAttribute("href")).toBe("/settings");
    expect((await screen.findByText("about")).closest("a")?.getAttribute("href")).toBe("/about");
    /* Colour-audit icon rule: each menu label carries its own suited
       symbol — person, sprout, gear, info, sign-out; never two alike. */
    const glyphFor = (label: string) =>
      screen
        .getByText(label)
        .closest("a, button, [role='menuitem']")
        ?.querySelector("[data-glyph]")
        ?.getAttribute("data-glyph");
    const menuGlyphs = ["your page", "word garden", "settings", "about", "sign out"].map(glyphFor);
    expect(menuGlyphs).toEqual(["person", "sprout", "gear", "info", "sign-out"]);
    /* Nothing else competes: no section jumps remain. */
    expect(screen.queryByText("kept days")).toBeNull();
    expect(screen.queryByText("your hand")).toBeNull();
    expect(screen.queryByText("languages i read")).toBeNull();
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
    /* Signed out the bar has room: the sound control keeps its short
       label from sm up. */
    const signedOutSound = screen.getByRole("button", { name: /^sound:/ });
    expect(signedOutSound.querySelector("span[aria-hidden]")?.className).toContain("sm:inline");
    expect(screen.queryByRole("button", { name: /notifications/ })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign in" }));
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
  });
});

describe("SpoolThreadLine (b2 phone spool row)", () => {
  it("draws the caption, thread and popover for the signed-in home feed", async () => {
    const { container } = renderHeader(makeClient(baseState()));
    const row = container.querySelector("[data-spool-thread-line]");
    expect(row).toBeTruthy();
    expect(row?.className).toContain("sm:hidden");
    const scoped = within(row as HTMLElement);
    /* Caption carries the count with its period; the meter is the
       thread across the row, read by assistive tech in words. */
    expect(scoped.getByText("77 words left.")).toBeTruthy();
    const meter = scoped.getByRole("meter", { name: "words left today" });
    expect(meter.getAttribute("aria-valuenow")).toBe("77");
    expect(meter.getAttribute("aria-valuetext")).toBe("77 words left today");
    expect(meter.className).toContain("flex-1");
    const spoolButton = scoped.getByRole("button", { name: "your spool. 77 words left today." });
    expect(spoolButton.className).toContain("min-h-11");
    expect(spoolButton.className).toContain("w-full");
    expect(scoped.queryByRole("img", { name: "today is kept." })).toBeNull();

    const user = userEvent.setup();
    await user.click(spoolButton);
    expect(await screen.findByText(/77 words left today\. a new spool arrives at midnight, and reading is free\./)).toBeTruthy();
    const dialog = await screen.findByRole("dialog", { hidden: true });
    const labelId = dialog.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId ?? "")?.textContent).toBe("words left today.");
  });

  it("reads one word left with a singular caption", () => {
    const { container } = renderHeader(makeClient(baseState({ me: makeMe({ wordsUsedToday: 99 }) })));
    const scoped = within(container.querySelector("[data-spool-thread-line]") as HTMLElement);
    expect(scoped.getByText("1 word left.")).toBeTruthy();
    expect(scoped.getByRole("meter", { name: "words left today" }).getAttribute("aria-valuetext")).toBe("1 word left today");
    expect(scoped.getByRole("button", { name: "your spool. 1 word left today." })).toBeTruthy();
  });

  it("puts the seal dot at the right end of the row on a kept day, and explains it in the popover", async () => {
    const { container } = renderHeader(makeClient(baseState({ me: makeMe({ keptDates: ["2026-12-11"] }) })));
    const row = container.querySelector("[data-spool-thread-line]") as HTMLElement;
    const scoped = within(row);
    const seal = scoped.getByRole("img", { name: "today is kept." });
    expect(seal.className).toContain("bg-seal");
    const meter = scoped.getByRole("meter", { name: "words left today" });
    expect(meter.compareDocumentPosition(seal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const user = userEvent.setup();
    await user.click(scoped.getByRole("button", { name: /your spool/ }));
    expect(await screen.findByText(/77 words left today\. a new spool/)).toBeTruthy();
    expect(screen.getAllByText("today is kept.").length).toBeGreaterThanOrEqual(1);
  });

  it("shows no thread row away from the home feed, and none signed out", () => {
    window.history.pushState({}, "", "/me");
    const { container } = renderHeader(makeClient(baseState()));
    expect(container.querySelector("[data-spool-thread-line]")).toBeNull();
    /* The desktop bar meter is untouched by the gate. */
    expect(screen.getAllByRole("meter", { name: "words left today" })).toHaveLength(1);

    cleanup();
    window.history.pushState({}, "", "/");
    const signedOut = renderHeader(makeClient(baseState({ me: null })));
    expect(signedOut.container.querySelector("[data-spool-thread-line]")).toBeNull();
    expect(screen.queryByRole("meter")).toBeNull();
  });
});

describe("AppHeader narrow-width structure", () => {
  it("keeps every header piece inside phone widths structurally", () => {
    renderHeader(makeClient(baseState()));
    const meters = screen.getAllByRole("meter", { name: "words left today" });
    /* Both meters stay readings (tabIndex -1); the spool buttons around
       them are the tab stops and tap targets (R7 popover). */
    expect(meters).toHaveLength(2);
    for (const meter of meters) {
      expect(meter.tabIndex).toBe(-1);
    }
    /* b2 phone structure: below `sm` the bar spool wrapper is hidden
       and the thread row under the hairline carries the count; at
       `sm` and up the bar meter shows and the row is hidden. */
    const spoolButtons = screen.getAllByRole("button", { name: /your spool/ });
    expect(spoolButtons).toHaveLength(2);
    const headerEl = screen.getByText("Stitched Thoughts").closest("header");
    expect(headerEl?.querySelector("div.hidden.sm\\:block")).toBeTruthy();
    const threadRow = headerEl?.parentElement?.querySelector("[data-spool-thread-line]");
    expect(threadRow?.className).toContain("sm:hidden");
    expect(screen.getByText("77 words left.")).toBeTruthy();
    /* From xs (384px) the header mirrors the column's left padding so
       the wordmark shares the text edge with the threads below; under
       384px it insets less (pl-2) so the one-line wordmark keeps at
       least 8px of air from search at 320px with 44px targets (b2). */
    const bar = screen.getByText("Stitched Thoughts").parentElement;
    expect(bar?.className).toContain("pl-2");
    expect(bar?.className).toContain("xs:pl-8");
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
    expect(wordmark.className).toContain("md:text-title");
    /* The trigger is named by the pen name at every width; the name
       shows from sm, an account mark below it. */
    const accountTrigger = screen.getByRole("button", { name: "late_ferry" });
    const nameLabel = accountTrigger.querySelector("span");
    expect(nameLabel?.textContent).toBe("late_ferry");
    expect(nameLabel?.className).toContain("hidden");
    expect(nameLabel?.className).toContain("sm:inline");
    expect(accountTrigger.querySelector("svg")?.getAttribute("class")).toContain("sm:hidden");
    /* The sound control sits in the header bar at every width,
       signed in or out (W1). Signed in, the bar keeps inside the
       reading column, so it is the icon alone (its sway hint invites). */
    const soundButton = screen.getByRole("button", { name: "sound: no sound." });
    const shortLabel = soundButton.querySelector("span[aria-hidden]");
    expect(shortLabel?.textContent).toBe("sound off.");
    expect(shortLabel?.className).toBe("hidden");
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

  it("counts kept days in the account menu header", async () => {
    renderHeader(
      makeClient(baseState({ me: makeMe({ keptDates: ["2026-12-10", "2026-12-11"] }) })),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "late_ferry" }));
    expect(await screen.findByText("2 kept days.")).toBeTruthy();
    expect((await screen.findByText("settings")).closest("a")?.getAttribute("href")).toBe("/settings");
  });
});
