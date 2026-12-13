import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { SignInDialog } from "@/features/me/sign-in-dialog";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { ClientState, Me } from "@/domain/types";
import { Toaster } from "@/ui";
import { SettingsPage } from "./settings-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }),
}));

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

function makeClient(initial: ClientState) {
  const client = makeFakeStitchedClient(initial);
  const baseSetReadLanguages = client.setReadLanguages;
  const setReadLanguages = vi.fn(async (langs: string[]) => {
    await baseSetReadLanguages(langs);
  });
  client.setReadLanguages = setReadLanguages;
  const baseSetHandMark = client.setHandMark;
  client.setHandMark = vi.fn(async (mark: Parameters<typeof baseSetHandMark>[0]) => {
    await baseSetHandMark(mark);
  });
  const baseSignOut = client.signOut;
  client.signOut = vi.fn(async () => {
    await baseSignOut();
  });
  client.getEmailPreferences = vi.fn(async () => ({ ...DEFAULT_EMAIL_PREFERENCES }));
  client.setEmailPreferences = vi.fn(async () => undefined);
  return { client, setReadLanguages };
}

function baseState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe({ readLanguages: ["en"] }),
    threads: [],
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: ["en"],
    ...overrides,
  };
}

function renderSettings(client: ReturnType<typeof makeClient>["client"]) {
  return render(
    <StitchedProvider client={client}>
      <Toaster>
        <>
          <SignInDialog open={false} onOpenChange={() => {}} />
          <SettingsPage />
        </>
      </Toaster>
    </StitchedProvider>,
  );
}

describe("SettingsPage", () => {
  it("carries the five sections in the nav with periods on the headings", async () => {
    const { client } = makeClient(baseState());
    renderSettings(client);
    expect(screen.getByRole("heading", { name: "settings." })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "settings sections" });
    expect(within(nav).getByRole("link", { name: "your page" }).getAttribute("href")).toBe("/me");
    for (const label of ["profile", "reading", "letters", "account", "safety"]) {
      expect(within(nav).getByRole("link", { name: label }).getAttribute("href")).toBe(`#${label}`);
    }
    expect(screen.getByRole("heading", { name: "profile." })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "reading." })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "account." })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "safety." })).toBeTruthy();
    /* Letters preferences mount signed in (one short line per stream). */
    expect(await screen.findByText("today's line, in your inbox.")).toBeTruthy();
    expect(screen.getByText("your hand, your languages, your letters, and your account.")).toBeTruthy();
  });

  it("collapses languages to its resting line and opens the full list on change", async () => {
    const { client, setReadLanguages } = makeClient(baseState());
    renderSettings(client);
    const reading = screen.getByRole("heading", { name: "reading." }).closest("section");
    if (reading === null) throw new Error("missing reading section");
    expect(within(reading).getByText("english.")).toBeTruthy();
    expect(within(reading).queryByRole("checkbox", { name: "english" })).toBeNull();

    const user = userEvent.setup();
    await user.click(within(reading).getByRole("button", { name: "change." }));
    expect(within(reading).getByRole("checkbox", { name: "english" }).getAttribute("aria-checked")).toBe("true");
    await user.click(within(reading).getByRole("checkbox", { name: "spanish" }));
    expect(setReadLanguages).toHaveBeenCalledWith(["en", "es"]);
    await user.click(within(reading).getByRole("button", { name: "hide." }));
    expect(within(reading).queryByRole("checkbox", { name: "english" })).toBeNull();
  });

  it("does the hand draw, redraw and remove in profile", async () => {
    const handMark = {
      id: "mine",
      width: 200,
      height: 70,
      strokes: [[10, 10, 60, 10, 60, 40, 10, 40]],
      createdAt: "2026-12-11T12:00:00",
    };
    const { client } = makeClient(baseState({ me: makeMe({ handMark, readLanguages: ["en"] }) }));
    renderSettings(client);
    expect(screen.getByRole("img", { name: "late_ferry's hand mark" })).toBeTruthy();
    expect(screen.getByText("late_ferry")).toBeTruthy();
    expect(screen.getByRole("button", { name: "redraw" })).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "remove" }));
    expect(client.setHandMark).toHaveBeenCalledWith(null);
    expect(await screen.findByText("your hand mark is removed.")).toBeTruthy();
  });

  it("keeps safety to one line and a link per row", () => {
    const { client } = makeClient(baseState());
    renderSettings(client);
    const safety = screen.getByRole("heading", { name: "safety." }).closest("section");
    if (safety === null) throw new Error("missing safety section");
    expect(within(safety).getByRole("link", { name: /safety\./ }).getAttribute("href")).toBe("/safety");
    expect(within(safety).getByText("reporting and blocking, in plain words.")).toBeTruthy();
    expect(within(safety).getByRole("link", { name: /privacy\./ }).getAttribute("href")).toBe("/privacy");
    expect(within(safety).getByText("what is collected, and what never is.")).toBeTruthy();
    expect(within(safety).getByRole("link", { name: /terms\./ }).getAttribute("href")).toBe("/terms");
    expect(within(safety).getByText("the agreement you write by.")).toBeTruthy();
  });

  it("signs out from the account section", async () => {
    const { client } = makeClient(baseState());
    renderSettings(client);
    expect(screen.getByText(/this demo signs in on this device only/)).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "sign out" }));
    expect(client.signOut).toHaveBeenCalledTimes(1);
  });

  it("works signed out for reading and safety, and asks for sign-in elsewhere", async () => {
    const { client, setReadLanguages } = makeClient(
      baseState({ me: null, readLanguages: ["en"] }),
    );
    renderSettings(client);
    const reading = screen.getByRole("heading", { name: "reading." }).closest("section");
    if (reading === null) throw new Error("missing reading section");
    expect(within(reading).getByText("english.")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(within(reading).getByRole("button", { name: "change." }));
    await user.click(within(reading).getByRole("checkbox", { name: "french" }));
    expect(setReadLanguages).toHaveBeenCalledWith(["en", "fr"]);

    expect(screen.getByText("letters begin once you sign in. nothing sends by default.")).toBeTruthy();
    expect(screen.getByText("sign in to see your sessions and passkeys.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "sign out" })).toBeNull();
  });
});
