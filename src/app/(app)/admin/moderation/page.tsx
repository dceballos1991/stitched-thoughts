import { Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { authSql } from "@/lib/auth/core";
import { requireWriter } from "@/lib/auth/require-writer";
import {
  dismissReports as dismissReportsCore,
  getReportReporters,
  hideStitch as hideStitchCore,
  unhideStitch as unhideStitchCore,
  type ModerationDeps,
} from "@/lib/moderation/actions";
import {
  loadAiReviewQueue,
  loadAttemptsView,
  loadQueue,
  type AiQueueRow,
  type AttemptViewRow,
} from "@/lib/moderation/queue";
import { getModerationPool } from "@/lib/moderation/reveal-client";
import { STEWARDS_CANNOT_REVEAL_SENTENCE } from "@/lib/moderation/safety-content";
import { QueueClient } from "./queue-client";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";
import { FormShell } from "@/features/reading/shells";

// Steward/owner moderation queue (plan 10, D-31). Server page: the
// role is re-read fresh via requireWriter, the queue loads only for
// steward|owner, and the Server Actions bound here re-resolve the
// writer on every call (no captured role). Dynamic by construction
// (session headers read); Cache-Control private, no-store is
// stamped by src/proxy.ts (headers are read-only in Server
// Components). Note: Cache Components rejects a `force-dynamic`
// segment export (plan 13 finding), so dynamism comes from the
// headers read instead — same effect, no export.

export const metadata: Metadata = {
  title: "moderation",
  robots: NOINDEX_ROBOTS,
};

async function moderationDeps(): Promise<ModerationDeps> {
  const writer = await requireWriter(await headers(), authSql);
  return {
    writer: {
      userId: writer.userId,
      sessionTokenHash: writer.sessionTokenHash,
      role: writer.role,
      status: writer.status,
    },
    moderatorSql: getModerationPool(),
    runtimeSql: authSql,
  };
}

// The headers()/session reads sit inside Suspense (Cache
// Components pattern, as on the sign-in page): without the
// boundary the prerender attempt errors and the client tree
// never hydrates.
export default function ModerationPage() {
  return (
    <Suspense fallback={<section className="mx-auto max-w-column"><FormShell /></section>}>
      <ModerationContent />
    </Suspense>
  );
}

async function ModerationContent() {
  const requestHeaders = await headers();

  let writer: Awaited<ReturnType<typeof requireWriter>> | null = null;
  try {
    writer = await requireWriter(requestHeaders, authSql);
  } catch {
    writer = null;
  }

  if (writer === null) {
    return (
      <section className="mx-auto max-w-column">
        <h1 className="font-serif text-title">moderation.</h1>
        <p className="mt-3 text-ui">
          sign in with a steward or owner account to see the queue.
        </p>
      </section>
    );
  }

  if (writer.role !== "steward" && writer.role !== "owner") {
    return (
      <section className="mx-auto max-w-column">
        <h1 className="font-serif text-title">moderation.</h1>
        <p className="mt-3 text-ui">
          the queue is for stewards and the owner.{" "}
          {STEWARDS_CANNOT_REVEAL_SENTENCE}
        </p>
      </section>
    );
  }

  let moderatorSql: ReturnType<typeof getModerationPool> | null = null;
  try {
    moderatorSql = getModerationPool();
  } catch {
    moderatorSql = null;
  }
  const rows = await loadQueue({
    sql: authSql,
    role: writer.role,
    moderatorSql: moderatorSql ?? undefined,
  });
  let aiRows: AiQueueRow[] = [];
  let attempts: AttemptViewRow[] = [];
  if (moderatorSql !== null) {
    try {
      aiRows = await loadAiReviewQueue({ sql: moderatorSql, role: writer.role });
    } catch {
      aiRows = [];
    }
    try {
      attempts = await loadAttemptsView({ sql: moderatorSql, role: writer.role });
    } catch {
      attempts = [];
    }
  }

  async function hideStitchAction(stitchId: string, reason: string) {
    "use server";
    await hideStitchCore(await moderationDeps(), stitchId, reason);
  }

  async function dismissReportsAction(stitchId: string, reason: string) {
    "use server";
    await dismissReportsCore(await moderationDeps(), stitchId, reason);
  }

  async function unhideStitchAction(stitchId: string, reason: string) {
    "use server";
    await unhideStitchCore(await moderationDeps(), stitchId, reason);
  }

  async function getReportersAction(stitchId: string) {
    "use server";
    return getReportReporters(await moderationDeps(), stitchId);
  }

  return (
    <section className="mx-auto max-w-column">
      <h1 className="font-serif text-title">moderation queue.</h1>
      <QueueClient
        rows={rows}
        aiRows={aiRows}
        attempts={attempts}
        isOwner={writer.role === "owner"}
        actions={{
          hideStitch: hideStitchAction,
          dismissReports: dismissReportsAction,
          unhideStitch: unhideStitchAction,
          getReporters: getReportersAction,
        }}
      />
    </section>
  );
}
