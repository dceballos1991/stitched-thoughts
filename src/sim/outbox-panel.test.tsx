import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import { createSimClient, type SimClient } from "./client";
import { SimLettersPanel } from "./outbox-panel";

const clients: SimClient[] = [];

function makeClient(): SimClient {
  const client = createSimClient();
  clients.push(client);
  client.hydrate();
  return client;
}

function renderLetters(client: SimClient): void {
  render(
    <StitchedProvider client={client}>
      <SimLettersPanel />
    </StitchedProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  globalThis.localStorage?.clear();
});

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.dispose();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("SimLettersPanel", () => {
  it("is inert and disabled while signed out", () => {
    const client = makeClient();
    renderLetters(client);
    expect(screen.getByText("fake outbox. nothing is sent from the simulator.")).toBeTruthy();
    expect(screen.getByText(/nothing is queued while signed out/)).toBeTruthy();
    const digestToggle = screen.getByRole("button", {
      name: "a thread you are in moved",
    }) as HTMLButtonElement;
    expect(digestToggle.disabled).toBe(true);
    expect(screen.queryByText("today's line.")).toBeNull();
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });

  it("queues a line letter when cadence and window are chosen", async () => {
    const client = makeClient();
    await client.signIn({ penName: "letter writer" });
    renderLetters(client);

    fireEvent.click(screen.getByText("daily"));
    // No window is preselected: the writer still has to choose one.
    expect(screen.getByText("choose morning or evening.")).toBeTruthy();
    fireEvent.click(screen.getByText("morning"));

    expect(await client.getEmailPreferences()).toEqual({
      ...DEFAULT_EMAIL_PREFERENCES,
      lineCadence: "daily",
      lineWindow: "morning",
    });
    expect(screen.getByText("today's line.")).toBeTruthy();
    const head = client.getSnapshot().dailyLine?.text;
    if (head) expect(screen.getByText(head)).toBeTruthy();
    expect(screen.getByText(/queued for today, morning/)).toBeTruthy();

    const action = screen.getByText("continue it.");
    expect(action.tagName).toBe("SPAN");
    expect(action.closest("a")).toBeNull();
    fireEvent.click(action);
    expect(document.querySelectorAll("a")).toHaveLength(0);
    expect((await client.getEmailPreferences()).lineCadence).toBe("daily");
  });

  it("shows a digest-paced invite prompt after an invitation arrives", async () => {
    const client = makeClient();
    await client.signIn({ penName: "letter writer" });
    renderLetters(client);

    expect(client.inviteMeNow()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "invited to add a stitch" }));

    expect((await client.getEmailPreferences()).invites).toBe(true);
    expect(screen.getByText("you were invited to add a stitch.")).toBeTruthy();
    expect(screen.getByText("someone invited you to add a stitch.")).toBeTruthy();
    // The digest toggle alone never turns an invite into a digest line.
    expect(screen.queryByText("a thread you are in moved since you left it.")).toBeNull();
  });

  it("pauses and resumes letters without withdrawing consent", async () => {
    const client = makeClient();
    await client.signIn({ penName: "letter writer" });
    renderLetters(client);
    fireEvent.click(screen.getByText("daily"));
    fireEvent.click(screen.getByText("morning"));
    expect(screen.getByText("today's line.")).toBeTruthy();

    fireEvent.click(screen.getByText("pause letters for a month"));
    const paused = await client.getEmailPreferences();
    expect(paused.pausedUntil).toBe("2026-07-10");
    expect(paused.lineCadence).toBe("daily");
    expect(screen.getByText("letters are paused. nothing is queued.")).toBeTruthy();
    expect(screen.queryByText("today's line.")).toBeNull();

    fireEvent.click(screen.getByText("resume letters"));
    expect((await client.getEmailPreferences()).pausedUntil).toBeNull();
    expect(screen.getByText("today's line.")).toBeTruthy();
  });
});

describe("sim lifecycle preferences persistence (WP-S)", () => {
  it("persists with the sim state into a new client", async () => {
    const first = makeClient();
    await first.signIn({ penName: "letter writer" });
    const next = {
      ...DEFAULT_EMAIL_PREFERENCES,
      lineCadence: "weekly" as const,
      lineWindow: "evening" as const,
      digest: true,
      pausedUntil: "2026-07-10",
    };
    await first.setEmailPreferences(next);
    first.dispose();

    const second = makeClient();
    expect(second.getSnapshot().me?.penName).toBe("letter writer");
    expect(await second.getEmailPreferences()).toEqual(next);
    expect(second.getSnapshot().emailPreferences).toEqual(next);
  });

  it("keeps preferences per writer across sign-out and sign-in", async () => {
    const client = makeClient();
    await client.signIn({ penName: "letter writer" });
    await client.setEmailPreferences({ ...DEFAULT_EMAIL_PREFERENCES, digest: true });

    await client.signOut();
    expect(await client.getEmailPreferences()).toEqual(DEFAULT_EMAIL_PREFERENCES);
    await expect(
      client.setEmailPreferences({ ...DEFAULT_EMAIL_PREFERENCES, digest: true }),
    ).rejects.toMatchObject({ code: "not-allowed" });

    await client.signIn({ penName: "other writer" });
    expect(await client.getEmailPreferences()).toEqual(DEFAULT_EMAIL_PREFERENCES);

    await client.signOut();
    await client.signIn({ penName: "letter writer" });
    expect(await client.getEmailPreferences()).toEqual({
      ...DEFAULT_EMAIL_PREFERENCES,
      digest: true,
    });
  });

  it("normalises hostile writes instead of storing them", async () => {
    const client = makeClient();
    await client.signIn({ penName: "letter writer" });
    await client.setEmailPreferences({
      lineCadence: "daily",
      lineWindow: "evening",
      digest: true,
      invites: false,
      boundMonth: false,
      productNotes: false,
      pausedUntil: "not-a-day",
    } as never);
    expect(await client.getEmailPreferences()).toEqual({
      ...DEFAULT_EMAIL_PREFERENCES,
      lineCadence: "daily",
      lineWindow: "evening",
      digest: true,
    });
  });
});
