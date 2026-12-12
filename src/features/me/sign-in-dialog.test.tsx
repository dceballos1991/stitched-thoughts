import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import type { StitchedClient } from "@/data/client";
import type { ClientState } from "@/domain/types";
import { StitchedError } from "@/data/errors";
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

function makeClient(initialThreads: ClientState["threads"] = []) {
  let state: ClientState = {
    ready: true,
    me: null,
    threads: initialThreads,
    notifications: [],
    seed: "ferry",
    readLanguages: [],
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
          claimed: true,
          spoolByUnit: { word: 0, char: 0 },
          lastSignature: null,
          following: [],
          keeps: [],
          readLanguages: [],
          blockedHands: [],
        },
      };
      notify();
    }),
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
    openThread: vi.fn(async () => {
      throw new Error("not used");
    }),
    addStitch: vi.fn(async () => {
      throw new Error("not used");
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
  return screen.getByRole("button", { name: "sign in", hidden: true }) as HTMLButtonElement;
}

function typePenName(value: string) {
  const input = screen.getByLabelText("pen name");
  fireEvent.change(input, { target: { value } });
  return input;
}

function blurPenName() {
  fireEvent.blur(screen.getByLabelText("pen name"));
}

describe("SignInDialog", () => {
  it("shows the quiet copy under the field", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    expect(
      await screen.findByText("this is how named stitches are signed. you can always write anonymously."),
    ).toBeTruthy();
  });

  it("rejects a pen name shorter than 3 characters, only after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("a");
    expect(screen.queryByText("at least 3 characters.")).toBeNull();
    typePenName("ab");
    expect(screen.queryByText("at least 3 characters.")).toBeNull();
    blurPenName();
    const error = await screen.findByText("at least 3 characters.");
    expect(beginButton().disabled).toBe(true);
    const input = screen.getByLabelText("pen name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  });

  it("rejects a pen name longer than 20 characters after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("abcdefghijklmnopqrstu");
    expect(screen.queryByText("at most 20 characters.")).toBeNull();
    blurPenName();
    expect(await screen.findByText("at most 20 characters.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("rejects characters outside letters, numbers, space, dot, underscore, and hyphen after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("bad!!");
    blurPenName();
    expect(
      await screen.findByText("letters, numbers, space, dot, underscore, or hyphen only."),
    ).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("rejects a pen name of pure punctuation after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("...");
    blurPenName();
    expect(
      await screen.findByText("letters, numbers, space, dot, underscore, or hyphen only."),
    ).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("maps a client failure to copy wired to the input, never the raw message", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.signIn = vi.fn(async () => {
      throw new StitchedError("invalid-pen-name", "raw backend prose");
    });
    renderDialog(client, () => {});
    const user = userEvent.setup();
    await screen.findByLabelText("pen name");
    typePenName("late_ferry");
    await user.click(beginButton());
    const error = await screen.findByText("that pen name does not work. try another.");
    expect(screen.queryByText("raw backend prose")).toBeNull();
    const input = screen.getByLabelText("pen name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  });

  it("signs in with a valid pen name, closes, and welcomes the writer", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    const user = userEvent.setup();
    await screen.findByLabelText("pen name");
    typePenName("late_ferry");
    expect(screen.queryByText("at least 3 characters.")).toBeNull();
    expect(beginButton().disabled).toBe(false);

    await user.click(beginButton());
    await waitFor(() => expect(client.signIn).toHaveBeenCalledWith({ penName: "late_ferry" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(await screen.findByText("welcome, late_ferry.")).toBeTruthy();
  });

  it("names a reserved pen name after blur, while typing continues", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("admin");
    expect(screen.queryByText("that name is reserved. try another.")).toBeNull();
    blurPenName();
    expect(await screen.findByText("that name is reserved. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
    typePenName("adminx");
    expect(screen.queryByText("that name is reserved. try another.")).toBeNull();
    expect(beginButton().disabled).toBe(false);
  });

  it("names a profane pen name after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("fuckyou99");
    blurPenName();
    expect(await screen.findByText("that name is not allowed. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("names a taken pen name, case and lookalikes included", async () => {
    stubMatchMedia(false);
    const client = makeClient([
      {
        id: "t1",
        form: "fragment",
        title: null,
        seed: null,
        tags: [],
        lang: "en",
        dailyLineId: null,
        dailyLineHead: null,
        createdAt: "2026-12-11T10:00:00",
        knottedAt: null,
        keptByMe: false,
        stitches: [
          {
            id: "s1",
            threadId: "t1",
            hand: "h1",
            signature: "named",
            penName: "marrow",
            isMine: false,
            text: "a quiet stitch",
            createdAt: "2026-12-11T10:00:00",
          },
        ],
      },
    ]);
    renderDialog(client, () => {});
    await screen.findByLabelText("pen name");
    typePenName("MARROW");
    blurPenName();
    expect(await screen.findByText("that pen name is taken. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
    typePenName("m\u0430rrow");
    expect(await screen.findByText("that pen name is taken. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("accepts a decomposed-accent name and signs in with its NFC form", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    const user = userEvent.setup();
    await screen.findByLabelText("pen name");
    typePenName("rene\u0301e");
    blurPenName();
    expect(screen.queryByText("letters, numbers, space, dot, underscore, or hyphen only.")).toBeNull();
    expect(beginButton().disabled).toBe(false);
    await user.click(beginButton());
    await waitFor(() => expect(client.signIn).toHaveBeenCalledWith({ penName: "ren\u00E9e" }));
  });

  it("uses a drawer on narrow screens", async () => {
    stubMatchMedia(true);
    renderDialog(makeClient(), () => {});
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
    expect(await screen.findByLabelText("pen name")).toBeTruthy();
  });
});
