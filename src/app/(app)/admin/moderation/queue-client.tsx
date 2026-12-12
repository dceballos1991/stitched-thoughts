"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/ui";
import { STEWARDS_CANNOT_REVEAL_SENTENCE } from "@/lib/moderation/safety-content";
import type { QueueRow } from "@/lib/moderation/queue";
import type { ReportReporter } from "@/lib/moderation/actions";

// Steward queue UI (plan 10). Rows arrive from the server page already
// in steward-DTO shape: tiers and age buckets only, never an author
// id, email, or reporter identity. The reporter list renders only
// when the server says the caller is the owner (isOwner); stewards
// get no reporter control at all. A reason is required to enable
// hide or dismiss (moderation_actions.reason_internal is NOT NULL).
// Actions are Server Actions bound by the page; errors surface as
// one quiet line, never server text.

export type QueueClientActions = {
  hideStitch: (stitchId: string, reason: string) => Promise<unknown>;
  dismissReports: (stitchId: string, reason: string) => Promise<unknown>;
  getReporters: (stitchId: string) => Promise<ReportReporter[]>;
};

type QueueClientProps = {
  rows: QueueRow[];
  isOwner: boolean;
  actions: QueueClientActions;
};

function minuteText(iso: string): string {
  return iso.slice(0, 16).replace("T", " ");
}

export function QueueClient({ rows, isOwner, actions }: QueueClientProps) {
  const router = useRouter();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [reporters, setReporters] = useState<Record<string, ReportReporter[]>>({});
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

  return (
    <div>
      <p className="mt-3 text-ui text-ink-soft">
        {STEWARDS_CANNOT_REVEAL_SENTENCE} reports are weighed by
        reporter age, never counted raw.
      </p>
      {failed ? (
        <p className="mt-3 font-mono text-meta text-danger">
          that did not go through.
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="mt-6 text-ui">the queue is empty.</p>
      ) : (
        <ul className="mt-6 flex flex-col gap-6">
          {rows.map((row) => {
            const reason = reasons[row.stitchId] ?? "";
            const canAct = reason.trim().length > 0 && busyId !== row.stitchId;
            const reporterList = reporters[row.stitchId];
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
                <div className="mt-3 flex flex-col gap-2">
                  <Input
                    aria-label="reason"
                    placeholder="reason (required)"
                    value={reason}
                    onChange={(event) =>
                      setReasons((current) => ({
                        ...current,
                        [row.stitchId]: event.target.value,
                      }))
                    }
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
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
