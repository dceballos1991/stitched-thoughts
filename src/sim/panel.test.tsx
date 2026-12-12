import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StitchedProvider } from "@/data/provider";
import { localDate } from "@/domain/rules";
import { createSimClient, type SimClient } from "./client";
import { SimPanel } from "./panel";

let client: SimClient;

function renderPanel(): void {
  render(
    <StitchedProvider client={client}>
      <SimPanel />
    </StitchedProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  globalThis.localStorage?.clear();
  client = createSimClient();
  client.hydrate();
});

afterEach(() => {
  cleanup();
  client.dispose();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("SimPanel", () => {
  it("is a labelled dialog: focus moves in on open, Escape closes and returns it (a11y#29)", async () => {
    renderPanel();
    const toggle = screen.getByRole("button", { name: /simulator/i });
    fireEvent.click(toggle);
    const dialog = screen.getByRole("dialog", { name: "simulator" });
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "simulator" })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("opens from the launcher and signs in as a random pen name", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    expect(screen.getByText("auto activity")).toBeTruthy();
    fireEvent.click(screen.getByText("sign in as a random pen name"));
    expect(client.getSnapshot().me).not.toBeNull();
    expect(screen.getByText(/signed in as/)).toBeTruthy();
  });

  it("runs the world controls", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    fireEvent.click(screen.getByText("sign in as a random pen name"));

    const threadCount = client.getSnapshot().threads.length;
    fireEvent.click(screen.getByText("a new thread arrives"));
    expect(client.getSnapshot().threads).toHaveLength(threadCount + 1);

    const toggle = screen.getByRole("button", { name: "auto activity" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(client.isAutoActivityOn()).toBe(false);

    const historyRow = screen.getByText("give me a writing history").closest("button");
    expect((historyRow as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText("give me a writing history"));
    expect((client.getSnapshot().me?.keptDates.length ?? 0)).toBeGreaterThan(0);

    fireEvent.click(screen.getByText("skip to tomorrow"));
    expect(localDate(client.getSnapshot().now)).toBe("2026-06-11");

    fireEvent.click(screen.getByText("reset all data"));
    expect(client.getSnapshot().me).toBeNull();
    expect(screen.getByText("sign in as a random pen name")).toBeTruthy();
  });

  it("someone invites me adds an invited notification from a writer in the thread", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    fireEvent.click(screen.getByText("sign in as a random pen name"));
    fireEvent.click(screen.getByText("someone invites me to a thread"));
    const invited = client
      .getSnapshot()
      .notifications.filter((entry) => entry.kind === "invited");
    expect(invited).toHaveLength(1);
    // Privacy F12: the inviter is named only when they stitched the thread
    // named; an anonymous inviter (random in the sim) arrives as null.
    const thread = client
      .getSnapshot()
      .threads.find((entry) => entry.id === invited[0]?.threadId);
    expect(thread?.knottedAt).toBeNull();
    expect(thread?.stitches.some((stitch) => stitch.isMine)).toBe(false);
    const penName = invited[0]?.penName ?? null;
    if (penName !== null) {
      expect(thread?.stitches.some((stitch) => stitch.penName === penName)).toBe(true);
    }
  });

  it("shows group headings and sign-in hints on disabled rows only", async () => {
    renderPanel();
    expect(screen.getByText("sim")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    for (const heading of ["identity", "world", "strands", "time", "settings"]) {
      expect(screen.getByText(heading)).toBeTruthy();
    }
    expect(screen.getAllByText("sign in first")).toHaveLength(7);
    const stitchRow = screen.getByText("someone stitches my thread").closest("button");
    expect((stitchRow as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByText("sign in as a random pen name"));
    expect(screen.queryByText("sign in first")).toBeNull();
    const enabledRow = screen.getByText("someone stitches my thread").closest("button");
    expect((enabledRow as HTMLButtonElement).disabled).toBe(false);
  });

  it("strands: someone stitches while i write grows the loom thread by one stitch", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    const before = client
      .getSnapshot()
      .threads.find((thread) => thread.title === "What the Loom Kept");
    expect(before?.stitches).toHaveLength(13);
    fireEvent.click(screen.getByText("someone stitches while i write"));
    const after = client
      .getSnapshot()
      .threads.find((thread) => thread.title === "What the Loom Kept");
    expect(after?.stitches).toHaveLength(14);
    expect(after?.stitches[13]?.parentStitchId).toBe(before?.strands[2]?.endStitchId);
  });

  it("shows why a world button could not act, and clears it on success (flows#9)", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    fireEvent.click(screen.getByText("sign in as a random pen name"));
    fireEvent.click(screen.getByText("someone stitches a thread i opened"));
    expect(screen.getByText("no thread it can stitch.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("no thread it can stitch.");
    fireEvent.click(screen.getByText("a new thread arrives"));
    expect(screen.queryByText("no thread it can stitch.")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the toggle name resolves to the toggle alone; clicking it never signs out or resets (flows#10)", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "simulator" }));
    fireEvent.click(screen.getByText("sign in as a random pen name"));
    const penName = client.getSnapshot().me?.penName;
    const threadCount = client.getSnapshot().threads.length;
    const toggle = screen.getByRole("button", { name: "simulator" });
    fireEvent.click(toggle);
    expect(screen.queryByRole("dialog", { name: "simulator" })).toBeNull();
    expect(client.getSnapshot().me?.penName).toBe(penName);
    expect(client.getSnapshot().threads).toHaveLength(threadCount);
    fireEvent.click(screen.getByRole("button", { name: "simulator" }));
    expect(screen.getByRole("dialog", { name: "simulator" })).toBeTruthy();
    expect(client.getSnapshot().me?.penName).toBe(penName);
  });

  it("clears my hand mark", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /simulator/i }));
    fireEvent.click(screen.getByText("sign in as a random pen name"));
    await client.setHandMark({
      width: 200,
      height: 70,
      strokes: [[10, 10, 60, 10, 60, 30, 10, 30]],
    });
    expect(client.getSnapshot().me?.handMark).not.toBeNull();
    fireEvent.click(screen.getByText("clear my hand mark"));
    expect(client.getSnapshot().me?.handMark ?? null).toBeNull();
  });
});
