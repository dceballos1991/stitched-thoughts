import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SignInGateContextValue, StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import type { ClientState, Draft, Me } from "@/domain/types";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import {
  SoundProvider,
  soundStorageKeyForAccount,
  useSoundOptional,
  type SoundApi,
} from "@/ui/sound/provider";
import { installFakeAudioContext } from "@/ui/sound/fake-audio.test-util";
import { ScriptMeter } from "./script-meter";
import { SoundOffer, SOUND_OFFER_COPY } from "./sound-offer";
import {
  SignInGateProvider,
  WRITE_FIRST_INTERRUPT_COPY,
  WriteFirstGate,
  type HeldPublish,
} from "./write-first";

const NOW = "2026-06-15T12:00:00.000Z";

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-a",
    penName: "marrow",
    claimed: true,
    keptDates: [],
    spoolByUnit: { word: 0, char: 0 },
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeState(me: Me | null): ClientState {
  return {
    ready: true,
    me,
    threads: [],
    notifications: [],
    seed: "marrow",
    now: NOW,
    readLanguages: [],
  };
}

function renderWithClient(state: ClientState, ui: React.ReactNode): StitchedClient {
  const client = makeFakeStitchedClient(state);
  render(<StitchedProvider client={client}>{ui}</StitchedProvider>);
  return client;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let restoreAudio: () => void;
let capturedSound: SoundApi | null = null;

function SoundProbe() {
  const api = useSoundOptional();
  useEffect(() => {
    capturedSound = api;
  });
  return null;
}

function renderOffer(state: ClientState) {
  const client = makeFakeStitchedClient(state);
  render(
    <StitchedProvider client={client}>
      <SoundProvider accountId={state.me?.id ?? null}>
        <SoundProbe />
        <SoundOffer />
      </SoundProvider>
    </StitchedProvider>,
  );
  return client;
}

async function waitSoundResolved(): Promise<void> {
  await waitFor(() => expect(capturedSound?.storageKey).not.toBeNull());
}

beforeEach(() => {
  restoreAudio = installFakeAudioContext();
  capturedSound = null;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  restoreAudio();
  vi.restoreAllMocks();
});

describe("ScriptMeter", () => {
  it("counts English words against the word pool", () => {
    renderWithClient(
      makeState(makeMe({ spoolByUnit: { word: 13, char: 0 }, wordsUsedToday: 13 })),
      <ScriptMeter text="hello brave new world" />,
    );
    expect(screen.getByText("4 / 50 words")).toBeTruthy();
    expect(screen.getByText("83 words left today")).toBeTruthy();
  });

  it("counts Japanese characters against the independent char pool", () => {
    renderWithClient(
      makeState(
        makeMe({ spoolByUnit: { word: 100, char: 12 }, wordsUsedToday: 100 }),
      ),
      <ScriptMeter text={"\u3042".repeat(40)} />,
    );
    expect(screen.getByText("40 / 120 characters")).toBeTruthy();
    // Word pool exhausted, char pool still shows its own remaining.
    expect(screen.getByText("248 characters left today")).toBeTruthy();
  });

  it("is not in danger at exactly the stitch limit, and is over it", () => {
    const { unmount } = render(
      <StitchedProvider client={makeFakeStitchedClient(makeState(makeMe()))}>
        <ScriptMeter text={"\u3042".repeat(120)} />
      </StitchedProvider>,
    );
    const atLimit = screen.getByText("120 / 120 characters");
    expect(atLimit.className).not.toContain("text-danger");
    unmount();

    renderWithClient(
      makeState(makeMe()),
      <ScriptMeter text={"\u3042".repeat(121)} />,
    );
    expect(screen.getByText("121 / 120 characters").className).toContain("text-danger");
  });

  it("flags an over-long English stitch too", () => {
    renderWithClient(
      makeState(makeMe()),
      <ScriptMeter text={Array.from({ length: 51 }, () => "word").join(" ")} />,
    );
    expect(screen.getByText("51 / 50 words").className).toContain("text-danger");
  });

  it("shows the full pool signed out, and the singular at one left", () => {
    const { unmount } = render(
      <StitchedProvider client={makeFakeStitchedClient(makeState(null))}>
        <ScriptMeter text="hello world" />
      </StitchedProvider>,
    );
    expect(screen.getByText("2 / 50 words")).toBeTruthy();
    expect(screen.getByText("98 words left today")).toBeTruthy();
    unmount();

    renderWithClient(
      makeState(makeMe({ spoolByUnit: { word: 99, char: 0 }, wordsUsedToday: 99 })),
      <ScriptMeter text="" />,
    );
    expect(screen.getByText("1 word left today")).toBeTruthy();
  });
});

describe("SoundOffer", () => {
  it("offers after ever publishing, even when the kept day is old (E45)", async () => {
    renderOffer(makeState(makeMe({ keptDates: ["2026-01-01"] })));
    expect(await screen.findByText(SOUND_OFFER_COPY)).toBeTruthy();
    expect(screen.getByRole("button", { name: "turn them on" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "not now" })).toBeTruthy();
  });

  it("stays quiet when the writer has never published", async () => {
    renderOffer(makeState(makeMe({ keptDates: [] })));
    await waitSoundResolved();
    expect(capturedSound?.hasExplicitSetting).toBe(false);
    expect(screen.queryByText(SOUND_OFFER_COPY)).toBeNull();
  });

  it("stays quiet signed out", async () => {
    renderOffer(makeState(null));
    await waitSoundResolved();
    expect(screen.queryByText(SOUND_OFFER_COPY)).toBeNull();
  });

  it("stays quiet when this account already chose off", async () => {
    const key = await soundStorageKeyForAccount("me-a");
    localStorage.setItem(key, "off");
    renderOffer(makeState(makeMe({ keptDates: ["2026-01-01"] })));
    await waitSoundResolved();
    expect(capturedSound?.hasExplicitSetting).toBe(true);
    expect(screen.queryByText(SOUND_OFFER_COPY)).toBeNull();
  });

  it("reads only this account's key: another account's off does not silence this offer", async () => {
    const keyA = await soundStorageKeyForAccount("me-a");
    localStorage.setItem(keyA, "off");
    renderOffer(
      makeState(makeMe({ id: "me-b", keptDates: ["2026-01-01"] })),
    );
    expect(await screen.findByText(SOUND_OFFER_COPY)).toBeTruthy();
    expect(capturedSound?.storageKey).toBe(await soundStorageKeyForAccount("me-b"));
  });

  it("dismiss persists off under the account key and never re-offers", async () => {
    renderOffer(makeState(makeMe({ keptDates: ["2026-01-01"] })));
    expect(await screen.findByText(SOUND_OFFER_COPY)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "not now" }));
    await waitFor(() => expect(screen.queryByText(SOUND_OFFER_COPY)).toBeNull());
    expect(localStorage.getItem(await soundStorageKeyForAccount("me-a"))).toBe("off");
    expect(capturedSound?.setting).toBe("off");
    expect(capturedSound?.hasExplicitSetting).toBe(true);
  });

  it("accept enters sounds mode under the account key", async () => {
    renderOffer(makeState(makeMe({ keptDates: ["2026-01-01"] })));
    expect(await screen.findByText(SOUND_OFFER_COPY)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "turn them on" }));
    await waitFor(() => expect(capturedSound?.setting).toBe("sounds"));
    expect(localStorage.getItem(await soundStorageKeyForAccount("me-a"))).toBe("sounds");
    expect(screen.queryByText(SOUND_OFFER_COPY)).toBeNull();
  });
});

const HELD: HeldPublish = {
  draft: {
    kind: "stitch",
    threadId: "thread-1",
    text: "hello brave new world",
    signature: "anonymous",
    updatedAt: NOW,
  },
  clientMutationId: "mutation-held-1",
};

function renderGate(
  state: ClientState,
  gate: SignInGateContextValue | null,
  onPublishReady: (held: HeldPublish) => void,
): StitchedClient {
  const client = makeFakeStitchedClient(state);
  const tree = (
    <WriteFirstGate held={HELD} onPublishReady={onPublishReady}>
      <button type="button">add stitch</button>
    </WriteFirstGate>
  );
  render(
    <StitchedProvider client={client}>
      {gate === null ? tree : <SignInGateProvider value={gate}>{tree}</SignInGateProvider>}
    </StitchedProvider>,
  );
  return client;
}

function draftedTexts(client: StitchedClient): string[] {
  return (client.getSnapshot().drafts ?? []).map((draft: Draft) => draft.text);
}

describe("WriteFirstGate", () => {
  it("publishes directly once when already claimed, with no trial save", async () => {
    const onPublishReady = vi.fn();
    const client = renderGate(makeState(makeMe({ claimed: true })), null, onPublishReady);
    const saveDraft = vi.spyOn(client, "saveDraft");
    fireEvent.click(screen.getByRole("button", { name: "add stitch" }));
    await waitFor(() => expect(onPublishReady).toHaveBeenCalledTimes(1));
    expect(onPublishReady.mock.calls[0][0]).toBe(HELD);
    expect(saveDraft).not.toHaveBeenCalled();
    expect(screen.queryByText(WRITE_FIRST_INTERRUPT_COPY)).toBeNull();
  });

  it("holds signed out, then resumes once on claimed with the same mutation id", async () => {
    const onPublishReady = vi.fn();
    const gate = deferred<"claimed" | "abandoned">();
    const value: SignInGateContextValue = {
      requestSignIn: () => gate.promise,
      registerSignInOpener: vi.fn(),
    };
    const client = renderGate(makeState(null), value, onPublishReady);
    const saveDraft = vi.spyOn(client, "saveDraft");
    fireEvent.click(screen.getByRole("button", { name: "add stitch" }));

    expect(await screen.findByText(WRITE_FIRST_INTERRUPT_COPY)).toBeTruthy();
    expect(onPublishReady).not.toHaveBeenCalled();
    expect(draftedTexts(client)).toEqual(["hello brave new world"]);
    expect((saveDraft.mock.calls[0][0] as Draft).text).toBe("hello brave new world");

    await act(async () => {
      await client.signIn({ penName: "marrow" });
      gate.resolve("claimed");
    });
    await waitFor(() => expect(onPublishReady).toHaveBeenCalledTimes(1));
    const held = onPublishReady.mock.calls[0][0] as HeldPublish;
    expect(held).toBe(HELD);
    expect(held.clientMutationId).toBe("mutation-held-1");
    await waitFor(() => expect(screen.queryByText(WRITE_FIRST_INTERRUPT_COPY)).toBeNull());
  });

  it("rests the draft in the signed-out partition on abandoned, publishing nothing", async () => {
    const onPublishReady = vi.fn();
    const gate = deferred<"claimed" | "abandoned">();
    const value: SignInGateContextValue = {
      requestSignIn: () => gate.promise,
      registerSignInOpener: vi.fn(),
    };
    const client = renderGate(makeState(null), value, onPublishReady);
    fireEvent.click(screen.getByRole("button", { name: "add stitch" }));
    expect(await screen.findByText(WRITE_FIRST_INTERRUPT_COPY)).toBeTruthy();

    await act(async () => {
      gate.resolve("abandoned");
    });
    await waitFor(() => expect(screen.queryByText(WRITE_FIRST_INTERRUPT_COPY)).toBeNull());
    expect(onPublishReady).not.toHaveBeenCalled();
    expect(client.getSnapshot().me).toBeNull();
    expect(draftedTexts(client)).toEqual(["hello brave new world"]);
  });

  it("resolves abandoned with no opener registered", async () => {
    const onPublishReady = vi.fn();
    const client = renderGate(makeState(null), null, onPublishReady);
    fireEvent.click(screen.getByRole("button", { name: "add stitch" }));
    await waitFor(() => expect(draftedTexts(client)).toEqual(["hello brave new world"]));
    expect(onPublishReady).not.toHaveBeenCalled();
    expect(screen.queryByText(WRITE_FIRST_INTERRUPT_COPY)).toBeNull();
  });

  it("holds a signed-in but unclaimed writer the same way", async () => {
    const onPublishReady = vi.fn();
    const gate = deferred<"claimed" | "abandoned">();
    const value: SignInGateContextValue = {
      requestSignIn: () => gate.promise,
      registerSignInOpener: vi.fn(),
    };
    const client = renderGate(makeState(makeMe({ claimed: false })), value, onPublishReady);
    fireEvent.click(screen.getByRole("button", { name: "add stitch" }));
    expect(await screen.findByText(WRITE_FIRST_INTERRUPT_COPY)).toBeTruthy();
    expect(onPublishReady).not.toHaveBeenCalled();

    await act(async () => {
      await client.claimPenName({
        penName: "marrow",
        timezone: "UTC",
        readLanguages: [],
        acceptTerms: true,
        ageAttestation: true,
        turnstileToken: "test-token",
      });
      gate.resolve("claimed");
    });
    await waitFor(() => expect(onPublishReady).toHaveBeenCalledTimes(1));
    expect((onPublishReady.mock.calls[0][0] as HeldPublish).clientMutationId).toBe(
      "mutation-held-1",
    );
  });
});
