import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiQueueRow, QueueRow } from "@/lib/moderation/queue";
import { QueueClient, type QueueClientActions } from "./queue-client";

// Plan 20 WP-D queue UI: reports view unchanged + AI fields behind
// the stitch-first reveal; AI view leads quarantines; attempts view
// is metadata only; AI-hide reversal is offered to stewards.

afterEach(() => cleanup());

function actions(): QueueClientActions {
  return {
    hideStitch: vi.fn(async () => undefined),
    dismissReports: vi.fn(async () => undefined),
    unhideStitch: vi.fn(async () => undefined),
    getReporters: vi.fn(async () => []),
  };
}

const baseRow: QueueRow = {
  stitchId: "s1",
  stitchText: "words to judge",
  threadTitle: "a thread",
  signature: "anonymous",
  reportCount: 2,
  weightTier: "established",
  reporterAgeBucket: "31-365d",
  oldestAt: "2026-06-20T10:00:00.000Z",
  tier1: { verdict: "hold", reason: "derail", disposition: "hold" },
  tier2: {
    verdict: "hide",
    reason: "derail",
    confidenceBucket: "high",
    note: "single-token bait.",
  },
  reviewState: "proposed-hide",
  reversed: false,
  aiHidden: false,
  mode: "enforce",
};

describe("QueueClient (plan 20)", () => {
  it("shows the stitch first and reveals the AI read on request", async () => {
    render(
      <QueueClient
        rows={[baseRow]}
        aiRows={[]}
        attempts={[]}
        isOwner={false}
        actions={actions()}
      />,
    );
    expect(screen.getByText("words to judge")).toBeTruthy();
    expect(screen.queryByText(/tier 2 hide/)).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "show ai read" }),
    );
    expect(screen.getByText(/tier 2 hide/)).toBeTruthy();
    expect(screen.getByText(/single-token bait/)).toBeTruthy();
    expect(screen.getByText(/proposed-hide/)).toBeTruthy();
  });

  it("offers AI-hide reversal only on ai-hidden rows in the AI view", async () => {
    const aiRow: AiQueueRow = {
      stitchId: "s2",
      stitchText: "hidden words",
      threadTitle: null,
      signature: "named",
      quarantined: true,
      tier1: null,
      tier2: null,
      reviewState: "quarantined",
      reversed: false,
      aiHidden: true,
      mode: "enforce",
      stitchCreatedAt: "2026-06-20T11:00:00.000Z",
    };
    const acts = actions();
    render(
      <QueueClient
        rows={[]}
        aiRows={[aiRow]}
        attempts={[]}
        isOwner={false}
        actions={acts}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "ai reviewed" }),
    );
    expect(screen.getByText(/waiting for a second read/)).toBeTruthy();
    const input = screen.getByLabelText("reason");
    await userEvent.type(input, "reviewed clear");
    await userEvent.click(
      screen.getByRole("button", { name: "reverse ai hide" }),
    );
    expect(acts.unhideStitch).toHaveBeenCalledWith("s2", "reviewed clear");
  });

  it("attempts view shows metadata only", async () => {
    render(
      <QueueClient
        rows={[]}
        aiRows={[]}
        attempts={[
          {
            id: "a1",
            disposition: "reject",
            reason: "spam",
            confidenceBucket: "high",
            screens: { mash: false, spam: true, legal: false, repeatBucket: "none" },
            form: "fragment",
            unit: "word",
            units: 9,
            promptVersion: "v1",
            mode: "enforce",
            createdAt: "2026-06-20T11:00:00.000Z",
          },
        ]}
        isOwner={false}
        actions={actions()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "attempts" }),
    );
    expect(screen.getByText(/reject · spam/)).toBeTruthy();
    expect(screen.queryByText("words to judge")).toBeNull();
  });
});
