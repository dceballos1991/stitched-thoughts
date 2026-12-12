import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { StitchedProvider } from "@/data/provider";
import { localDate } from "@/domain/rules";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import { SeedStrip } from "./seed-strip";

const NOW = "2026-12-11T09:00:00.000Z";

function makeClient(): StitchedClient {
  // Plan 14b step 2: the shared fake harness over an empty snapshot.
  return makeFakeStitchedClient({
    ready: true,
    me: null,
    threads: [],
    notifications: [],
    seed: "harbour",
    readLanguages: [],
    now: NOW,
  });
}

let fake: ReturnType<typeof makeFakeSound>;

beforeEach(() => {
  fake = makeFakeSound();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

function renderStrip() {
  return render(
    <StitchedProvider client={makeClient()}>
      <FakeSoundProvider api={fake.api}>
        <SeedStrip />
      </FakeSoundProvider>
    </StitchedProvider>,
  );
}

describe("seed.reveal", () => {
  it("plays the first time the strip shows on a local day, and remembers the date", () => {
    const first = renderStrip();
    expect(fake.names()).toEqual(["seed.reveal"]);
    expect(localStorage.getItem("st-seed-heard")).toBe(localDate(new Date().toISOString()));

    first.unmount();
    renderStrip();
    expect(fake.names()).toEqual(["seed.reveal"]);
  });

  it("stays silent when the strip was already heard today", () => {
    localStorage.setItem("st-seed-heard", localDate(new Date().toISOString()));
    renderStrip();
    expect(fake.names()).toEqual([]);
  });

  it("does not burn the heard flag when the play is dropped, and replays on the first gesture", () => {
    vi.mocked(fake.api.play).mockImplementationOnce(() => false);
    const first = renderStrip();
    expect(localStorage.getItem("st-seed-heard")).toBeNull();

    window.dispatchEvent(new Event("pointerdown"));
    expect(fake.names()).toEqual(["seed.reveal"]);
    expect(localStorage.getItem("st-seed-heard")).toBe(localDate(new Date().toISOString()));

    window.dispatchEvent(new Event("pointerdown"));
    expect(fake.names()).toEqual(["seed.reveal"]);
    first.unmount();
  });
});
