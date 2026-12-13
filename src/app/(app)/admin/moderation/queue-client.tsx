"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/ui";
import { STEWARDS_CANNOT_REVEAL_SENTENCE } from "@/lib/moderation/safety-content";
import type {
  AiQueueRow,
  AttemptViewRow,
  QueueRow,
} from "@/lib/moderation/queue";
import type { ReportReporter } from "@/lib/moderation/actions";

// Steward queue UI (plan 10 + plan 20 WP-D). Three views: reports
// (unchanged weight ordering; AI rows never outrank a human
// report), AI reviewed (tier-2 verdicts, quarantines first), and
// attempts (terminal rejects / over-cap, metadata only). The
// stitch-first rule: the stitch and thread show first; the AI
// verdict, bucket and note reveal only when the steward asks to
// see the AI read. Rows arrive already in steward-DTO shape: no
// author id, email, reporter identity, or raw confidence ever
// reaches this component.

export type QueueClientActions = {
  hideStitch: (stitchId: string, reason: string) => Promise<unknown>;
  dismissReports: (stitchId: string, reason: string) => Promise<unknown>;
  unhideStitch: (stitchId: string, reason: string) => Promise<unknown>;
  getReporters: (stitchId: string) => Promise<ReportReporter[]>;
};

type QueueClientProps = {
  rows: QueueRow[];
  aiRows: AiQueueRow[];
  attempts: AttemptViewRow[];
  isOwner: boolean;
  actions: QueueClientActions;
};

type View = "reports" | "ai" | "attempts";

function minuteText(iso: string): string {
  return iso.slice(0, 16).replace("T", " ");
}

function aiLine(row: {
  tier1: QueueRow["tier1"];
  tier2: QueueRow["tier2"];
  reviewState: QueueRow["reviewState"];
  reversed: boolean;
  mode: string | null;
}): string {
  const parts: string[] = [];
  if (row.tier1 !== null) {
    parts.push(
      `tier 1 ${row.tier1.verdict}${row.tier1.reason !== null ? ` · ${row.tier1.reason}` : ""} · ${row.tier1.disposition}`,
    );
  }
  if (row.tier2 !== null) {
    parts.push(
      `tier 2 ${row.tier2.verdict} · ${row.tier2.reason} · ${row.tier2.confidenceBucket} confidence`,
    );
    if (row.tier2.note !== null) parts.push(row.tier2.note);
  }
  parts.push(`review ${row.reviewState}`);
  if (row.reversed) parts.push("ai hide reversed");
  if (row.mode !== null) parts.push(`mode ${row.mode}`);
  return parts.join(" · ");
}

export function QueueClient({
  rows,
  aiRows,
  attempts,
  isOwner,
  actions,
}: QueueClientProps) {
  const router = useRouter();
  const [view, setView] = useState<View>("reports");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [reporters, setReporters] = useState<Record<string, ReportReporter[]>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function run(
    stitchId: string,
    act: (stitchId: string, reason: string) => Promise<unknown>,
  ) {
    const reason = (reasons[stitchId] ?? "").trim();
    if (reason.length === 0 || busyId !== null) return;
    setBusyId(stitchId);
    setFailed(false);
    try {
      await act(stitchId, reason);
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  }

  async function showReporters(stitchId: string) {
    if (reporters[stitchId] !== undefined || busyId !== null) return;
    setBusyId(stitchId);
    setFailed(false);
    try {
      const list = await actions.getReporters(stitchId);
      setReporters((current) => ({ ...current, [stitchId]: list }));
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  }

  function reasonInput(stitchId: string) {
    return (
      <Input
        aria-label="reason"
        placeholder="reason (required)"
        value={reasons[stitchId] ?? ""}
        onChange={(event) =>
          setReasons((current) => ({
            ...current,
            [stitchId]: event.target.value,
          }))
        }
      />
    );
  }

  function revealButton(stitchId: string) {
    if (revealed[stitchId] === true) return null;
    return (
      <Button
        type="button"
        size="sm"
        variant="quiet"
        onClick={() =>
          setRevealed((current) => ({ ...current, [stitchId]: true }))
        }
      >
        show ai read
      </Button>
    );
  }

  const reversedCount = aiRows.filter((row) => row.reversed).length;

  return (
    <div>
      <p className="mt-3 text-ui text-ink-soft">
        {STEWARDS_CANNOT_REVEAL_SENTENCE} reports are weighed by
        reporter age, never counted raw.
      </p>
      {reversedCount > 0 ? (
        <p className="mt-2 text-ui text-ink-soft">
          {reversedCount}{" "}
          {reversedCount === 1 ? "ai hide reversed" : "ai hides reversed"} by
          stewards.
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={view === "reports" ? undefined : "quiet"}
          onClick={() => setView("reports")}
        >
          reports
        </Button>
        <Button
          type="button"
          size="sm"
          variant={view === "ai" ? undefined : "quiet"}
          onClick={() => setView("ai")}
        >
          ai reviewed
        </Button>
        <Button
          type="button"
          size="sm"
          variant={view === "attempts" ? undefined : "quiet"}
          onClick={() => setView("attempts")}
        >
          attempts
        </Button>
      </div>
      {failed ? (
        <p className="mt-3 font-mono text-meta text-danger">
          that did not go through.
        </p>
      ) : null}

      {view === "attempts" ? (
        attempts.length === 0 ? (
          <p className="mt-6 text-ui">no rejected or over-cap attempts.</p>
        ) : (
          <ul className="mt-6 flex flex-col gap-3">
            {attempts.map((attempt) => (
              <li
                key={attempt.id}
                className="rounded-xs border border-rule bg-paper-raised px-4 py-3 shadow-sheet"
              >
                <p className="font-mono text-meta text-ink-soft">
                  {attempt.disposition} · {attempt.reason ?? "no reason"} ·{" "}
                  {attempt.confidenceBucket} confidence · {attempt.form} ·{" "}
                  {attempt.units} {attempt.unit} · prompt{" "}
                  {attempt.promptVersion} · mode {attempt.mode} ·{" "}
                  {minuteText(attempt.createdAt)} utc
                </p>
              </li>
            ))}
          </ul>
        )
      ) : view === "ai" ? (
        aiRows.length === 0 ? (
          <p className="mt-6 text-ui">the ai has reviewed nothing yet.</p>
        ) : (
          <ul className="mt-6 flex flex-col gap-6">
            {aiRows.map((row) => {
              const reason = reasons[row.stitchId] ?? "";
              const canAct = reason.trim().length > 0 && busyId !== row.stitchId;
              return (
                <li
                  key={row.stitchId}
                  className="rounded-xs border border-rule bg-paper-raised px-4 py-3 shadow-sheet"
                >
                  <p className="font-serif text-piece">{row.stitchText}</p>
                  <p className="mt-2 font-mono text-meta text-ink-soft">
                    {row.threadTitle ?? "untitled"} · {row.signature} ·
                    stitch {minuteText(row.stitchCreatedAt)} utc
                    {row.quarantined
                      ? " · waiting for a second read"
                      : ""}
                  </p>
                  {revealed[row.stitchId] === true ? (
                    <p className="mt-2 font-mono text-meta text-ink-soft">
                      {aiLine(row)}
                    </p>
                  ) : (
                    revealButton(row.stitchId)
                  )}
                  <div className="mt-3 flex flex-col gap-2">
                    {reasonInput(row.stitchId)}
                    <div className="flex flex-wrap gap-2">
                      {row.aiHidden && !row.reversed ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={!canAct}
                          onClick={() => run(row.stitchId, actions.unhideStitch)}
                        >
                          reverse ai hide
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        disabled={!canAct}
                        onClick={() => run(row.stitchId, actions.hideStitch)}
                      >
                        hide stitch
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      ) : rows.length === 0 ? (
        <p className="mt-6 text-ui">the queue is empty.</p>
      ) : (
        <ul className="mt-6 flex flex-col gap-6">
          {rows.map((row) => {
            const reason = reasons[row.stitchId] ?? "";
            const canAct = reason.trim().length > 0 && busyId !== row.stitchId;
            const reporterList = reporters[row.stitchId];
            const hasAi =
              row.tier1 !== null ||
              row.tier2 !== null ||
              row.reviewState !== "none";
            return (
              <li
                key={row.stitchId}
                className="rounded-xs border border-rule bg-paper-raised px-4 py-3 shadow-sheet"
              >
                <p className="font-serif text-piece">{row.stitchText}</p>
                <p className="mt-2 font-mono text-meta text-ink-soft">
                  {row.threadTitle ?? "untitled"} · {row.signature} ·{" "}
                  {row.reportCount}{" "}
                  {row.reportCount === 1 ? "report" : "reports"} ·{" "}
                  {row.weightTier} · reporters {row.reporterAgeBucket} ·
                  oldest {minuteText(row.oldestAt)} utc
                </p>
                {hasAi ? (
                  revealed[row.stitchId] === true ? (
                    <p className="mt-2 font-mono text-meta text-ink-soft">
                      {aiLine(row)}
                    </p>
                  ) : (
                    revealButton(row.stitchId)
                  )
                ) : null}
                <div className="mt-3 flex flex-col gap-2">
                  {reasonInput(row.stitchId)}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      disabled={!canAct}
                      onClick={() => run(row.stitchId, actions.hideStitch)}
                    >
                      hide stitch
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="quiet"
                      disabled={!canAct}
                      onClick={() => run(row.stitchId, actions.dismissReports)}
                    >
                      dismiss reports
                    </Button>
                    {row.aiHidden && !row.reversed ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="quiet"
                        disabled={!canAct}
                        onClick={() => run(row.stitchId, actions.unhideStitch)}
                      >
                        reverse ai hide
                      </Button>
                    ) : null}
                    {isOwner ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="quiet"
                        disabled={busyId === row.stitchId}
                        onClick={() => showReporters(row.stitchId)}
                      >
                        who reported
                      </Button>
                    ) : null}
                  </div>
                </div>
                {reporterList !== undefined ? (
                  <ul className="mt-3 flex flex-col gap-1">
                    {reporterList.map((reporter, index) => (
                      <li
                        key={index}
                        className="font-mono text-meta text-ink-soft"
                      >
                        {reporter.penName ?? "unnamed"} ·{" "}
                        {reporter.reporterId ?? "no account"} · reported{" "}
                        {minuteText(reporter.reportedAt)} utc
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
