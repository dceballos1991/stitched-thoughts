// WP-C integration suite (plan 20, local Postgres): tier-1 wiring in
// the publish cores with injected fake moderators — reject, cached
// reject, quarantine (+ replay probe), legal-screen quarantine, hold
// quoteless stamps, unavailable (throwing/hanging), observe mode,
// over-cap, knotted-after-pass attempts, openThread variants,
// exact-text cache pass/legal override, and the deleteAccount purge.
// Never a live model call.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { penNameSkeleton } from "@/domain/rules";
import { hashSubject, rateLimitRecord } from "@/lib/rate-limit";
import { deleteAccountCore } from "./account";
import { openThreadCore } from "./open-thread";
import type { Form } from "@/domain/types";
import { textHash } from "@/lib/moderation/deterministic";
import { moderateAtWriteDetailed } from "@/lib/moderation/moderate";
import { PROMPT_VERSION } from "@/lib/moderation/prompts";
// eslint-disable-next-line no-restricted-imports -- contract harness: the sim fake is the shared test double by design
import { MODERATION_CONTRACT_ROWS, fakeModerator, fakeTier1, fakeTier2 } from "@/sim/moderator";
import {
  addStitchCore,
  type WriteDeps,
  type WriteModerationResult,
} from "./stitch";

const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return process.env.DATABASE_MIGRATION_URL?.trim() || runtimeUrl();
}

let runtimeClient: StitchedDbClient | null = null;
let ownerClient: StitchedDbClient | null = null;
function runtime(): StitchedDbClient {
  runtimeClient ??= createDbClient(runtimeUrl());
  return runtimeClient;
}
function owner(): StitchedDbClient {
  ownerClient ??= createDbClient(ownerUrl());
  return ownerClient;
}

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

type Fake = {
  calls: number;
  moderate: NonNullable<WriteDeps["moderate"]>;
};

function fakeOf(partial: Partial<WriteModerationResult>): Fake {
  const fake: Fake = {
    calls: 0,
    moderate: async () => {
      fake.calls += 1;
      return {
        disposition: "pass",
        verdict: "pass",
        reason: "sincere",
        confidence: 0.99,
        model: "fake/test-1",
        promptVersion: PROMPT_VERSION,
        usage: { input: 10, output: 3, cacheRead: 0, cacheCreation: 0 },
        ...partial,
      };
    },
  };
  return fake;
}

type SeededWriter = {
  userId: string;
  penName: string;
  deps: WriteDeps;
  plainDeps: WriteDeps;
};

async function seedWriter(moderation?: {
  moderate?: WriteDeps["moderate"];
  mode?: "observe" | "enforce";
  timeoutMs?: number;
}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = `pen ${randomUUID().slice(0, 8)}`;
  const email = `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  await sql`
    insert into "user" (id, name, email) values (${userId}, ${"Writer"}, ${email})`;
  await sql`
    insert into session (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
            now() + interval '30 days', date_trunc('minute', now()))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
       status, role, terms_version, age_attested_at, legal_hold_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)}, ${["en"]}, ${"UTC"},
            'active', 'writer', 'v1', date_trunc('minute', now()), null)`;
  const base: WriteDeps = {
    sql: runtime().sql,
    writer: { userId, sessionTokenHash: sessionHash },
    trackAggregate: async () => undefined,
    invalidateThreads: () => undefined,
    invalidateWriter: () => undefined,
  };
  return {
    userId,
    penName,
    plainDeps: base,
    deps: {
      ...base,
      ...(moderation?.moderate !== undefined ? { moderate: moderation.moderate } : {}),
      ...(moderation?.mode !== undefined ? { moderationMode: moderation.mode } : {}),
      ...(moderation?.timeoutMs !== undefined ? { moderateTimeoutMs: moderation.timeoutMs } : {}),
    },
  };
}

function mid(): string {
  return `mut-${randomUUID()}`;
}

async function openSimple(writer: SeededWriter, text: string) {
  return openThreadCore(
    {
      form: "fragment",
      title: null,
      text,
      signature: "named",
      useSeed: false,
      tags: [],
      clientMutationId: mid(),
    },
    writer.plainDeps,
  );
}

type AttemptRow = {
  stitch_id: string | null;
  disposition: string;
  verdict: string | null;
  reason: string | null;
  over_cap: boolean;
};
type VerdictRow = { verdict: string; reason: string; model: string };
type JobRow = { source: string; status: string };

async function attemptsFor(stitchId: string): Promise<AttemptRow[]> {
  return (await owner().sql`
    select stitch_id, disposition, verdict, reason, over_cap
    from moderation_attempts where stitch_id = ${stitchId}`) as unknown as AttemptRow[];
}
async function looseAttempts(): Promise<AttemptRow[]> {
  return (await owner().sql`
    select stitch_id, disposition, verdict, reason, over_cap
    from moderation_attempts where stitch_id is null order by created_at desc limit 50`) as unknown as AttemptRow[];
}
async function verdictsFor(stitchId: string): Promise<VerdictRow[]> {
  return (await owner().sql`
    select verdict, reason, model from moderation_verdicts
    where stitch_id = ${stitchId}`) as unknown as VerdictRow[];
}
async function jobsFor(stitchId: string): Promise<JobRow[]> {
  return (await owner().sql`
    select source, status from moderation_review_jobs
    where stitch_id = ${stitchId}`) as unknown as JobRow[];
}
async function spoolUsed(userId: string): Promise<number> {
  const rows = (await owner().sql`
    select coalesce(sum(units_used),0)::int as n from daily_spool where user_id = ${userId}`) as unknown as {
    n: number;
  }[];
  return rows[0]?.n ?? 0;
}
async function publishWriterHits(userId: string): Promise<number> {
  const rows = (await owner().sql`
    select coalesce(sum(hits),0)::int as n from rate_limit_windows
    where limiter = 'publish-writer' and bucket_key = ${hashSubject(userId)}`) as unknown as {
    n: number;
  }[];
  return rows[0]?.n ?? 0;
}
async function stitchRow(id: string) {
  const rows = (await owner().sql`
    select hidden_at, quarantined_at from stitches where id = ${id}`) as unknown as {
    hidden_at: string | null;
    quarantined_at: string | null;
  }[];
  return rows[0];
}
describeDb("WP-C moderation wiring (injected fakes, enforce/observe)", () => {
  it("reject: no stitch, no spool, no verdict/job, one attempt, cache row", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the ferry was late again");
    const fake = fakeOf({ disposition: "reject", verdict: "reject", reason: "spam", confidence: 0.95 });
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    const spoolBefore = await spoolUsed(b.userId);
    const writerHitsBefore = await publishWriterHits(b.userId);
    const text = "BUY CHEAP FOLLOWERS fast delivery order now";
    await expect(
      addStitchCore(
        { threadId: thread.id, text, signature: "named", clientMutationId: mid() },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "not-a-stitch" });
    expect(await spoolUsed(b.userId)).toBe(spoolBefore);
    expect(await publishWriterHits(b.userId)).toBe(writerHitsBefore);
    const loose = (await looseAttempts()).filter(
      (row) => row.disposition === "reject" && row.reason === "spam",
    );
    expect(loose.length).toBeGreaterThanOrEqual(1);
    expect(loose[0]?.stitch_id).toBeNull();
    const threadStitches = (await owner().sql`
      select count(*)::int as n from stitches where thread_id = ${thread.id}`) as unknown as {
      n: number;
    }[];
    expect(threadStitches[0]?.n).toBe(1);
    // Global cache entry written for the spam reject.
    const hash = await textHash(text, "fragment");
    const cache = (await owner().sql`
      select outcome, reason, scope from moderation_text_cache
      where text_hash = ${hash}`) as unknown as { outcome: string; reason: string; scope: string }[];
    expect(cache).toEqual([{ outcome: "reject", reason: "spam", scope: "global" }]);
  });

  it("cached reject: identical repost refuses without a model call", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the harbour lights were still on");
    const rejectFake = fakeOf({ disposition: "reject", verdict: "reject", reason: "spam", confidence: 0.95 });
    const b = await seedWriter({ moderate: rejectFake.moderate, mode: "enforce" });
    const text = "earn money fast with this crypto giveaway deal";
    await expect(
      addStitchCore({ threadId: thread.id, text, signature: "named", clientMutationId: mid() }, b.deps),
    ).rejects.toMatchObject({ code: "not-a-stitch" });
    const passFake = fakeOf({});
    const b2: WriteDeps = { ...b.deps, moderate: passFake.moderate };
    await expect(
      addStitchCore({ threadId: thread.id, text, signature: "named", clientMutationId: mid() }, b2),
    ).rejects.toMatchObject({ code: "not-a-stitch" });
    expect(passFake.calls).toBe(0);
  });

  it("quarantine: hidden stitch, spool spent, verdict+attempt+job committed, retry re-throws second-read", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the night bus stopped beside the depot");
    const fake = fakeOf({
      disposition: "quarantine",
      verdict: "reject",
      reason: "legal-floor",
      confidence: 0.97,
    });
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    const spoolBefore = await spoolUsed(b.userId);
    const mutation = mid();
    const text = "a quiet stitch that waits for a second read";
    await expect(
      addStitchCore({ threadId: thread.id, text, signature: "named", clientMutationId: mutation }, b.deps),
    ).rejects.toMatchObject({ code: "second-read" });
    const rows = (await owner().sql`
      select id from stitches where thread_id = ${thread.id} and seq = 2`) as unknown as { id: string }[];
    expect(rows).toHaveLength(1);
    const stitchId = rows[0]?.id as string;
    const row = await stitchRow(stitchId);
    expect(row?.hidden_at).not.toBeNull();
    expect(row?.quarantined_at).not.toBeNull();
    expect(await spoolUsed(b.userId)).toBeGreaterThan(spoolBefore);
    expect(await verdictsFor(stitchId)).toEqual([
      { verdict: "reject", reason: "legal-floor", model: "fake/test-1" },
    ]);
    const attempts = await attemptsFor(stitchId);
    expect(attempts.map((r) => r.disposition)).toEqual(["quarantine"]);
    const jobs = await jobsFor(stitchId);
    expect(jobs).toEqual([{ source: "hold", status: "pending" }]);
    const notifs = (await owner().sql`
      select count(*)::int as n from notifications where stitch_id = ${stitchId}`) as unknown as {
      n: number;
    }[];
    expect(notifs[0]?.n).toBe(0);
    // Retry same mutation: second-read again, no second row/debit/call.
    const callsBefore = fake.calls;
    await expect(
      addStitchCore({ threadId: thread.id, text, signature: "named", clientMutationId: mutation }, b.deps),
    ).rejects.toMatchObject({ code: "second-read" });
    expect(fake.calls).toBe(callsBefore);
    const again = (await owner().sql`
      select count(*)::int as n from stitches where thread_id = ${thread.id}`) as unknown as { n: number }[];
    expect(again[0]?.n).toBe(2);
  });

  it("legal screen quarantines an otherwise-passing stitch (enforce)", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the letter waited all winter");
    const fake = fakeOf({});
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    await expect(
      addStitchCore(
        {
          threadId: thread.id,
          text: "write to hunter2@example.com for more of this story",
          signature: "named",
          clientMutationId: mid(),
        },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "second-read" });
    const rows = (await owner().sql`
      select id, quarantined_at from stitches where thread_id = ${thread.id} and seq = 2`) as unknown as {
      id: string;
      quarantined_at: string | null;
    }[];
    expect(rows[0]?.quarantined_at).not.toBeNull();
  });

  it("hold publishes quoteless with verdict+attempt+job; pass stamps quoted (unsampled)", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the kettle was still warm");
    const holdFake = fakeOf({ disposition: "hold", verdict: "hold", reason: "derail", confidence: 0.8 });
    const b = await seedWriter({ moderate: holdFake.moderate, mode: "enforce" });
    const held = await addStitchCore(
      { threadId: thread.id, text: "lol", signature: "named", clientMutationId: mid() },
      b.deps,
    );
    expect(await stitchRow(held.id)).toEqual({ hidden_at: null, quarantined_at: null });
    expect(await verdictsFor(held.id)).toHaveLength(1);
    expect((await attemptsFor(held.id)).map((r) => r.disposition)).toEqual(["hold"]);
    expect(await jobsFor(held.id)).toEqual([{ source: "hold", status: "pending" }]);
    const notifs = (await owner().sql`
      select stitch_lead from notifications
      where stitch_id = ${held.id} and kind = 'stitched'`) as unknown as { stitch_lead: string | null }[];
    expect(notifs.length).toBeGreaterThanOrEqual(1);
    expect(notifs[0]?.stitch_lead).toBeNull();
  });

  it("unavailable (throwing and hanging fakes) publishes with a fail-open job", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the ferry was late again");
    const throwing = await seedWriter({
      moderate: async () => {
        throw new Error("provider exploded with hunter2@example.com inside");
      },
      mode: "enforce",
    });
    const first = await addStitchCore(
      { threadId: thread.id, text: "a sincere continuation follows here", signature: "named", clientMutationId: mid() },
      throwing.deps,
    );
    expect(await jobsFor(first.id)).toEqual([{ source: "fail-open", status: "pending" }]);
    expect((await attemptsFor(first.id))[0]?.disposition).toBe("unavailable");
    expect((await verdictsFor(first.id))[0]?.verdict).toBe("unavailable");

    const hanging = await seedWriter({
      moderate: () => new Promise<WriteModerationResult>(() => undefined),
      mode: "enforce",
      timeoutMs: 60,
    });
    const second = await addStitchCore(
      { threadId: thread.id, text: "another sincere continuation follows", signature: "named", clientMutationId: mid() },
      hanging.deps,
    );
    expect(await jobsFor(second.id)).toEqual([{ source: "fail-open", status: "pending" }]);
  });

  it("observe mode: low-effort rejects publish; legal quarantine still holds (F-6)", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the harbour wall held steady");
    const rejectFake = fakeOf({ disposition: "reject", verdict: "reject", reason: "spam", confidence: 0.95 });
    const b = await seedWriter({ moderate: rejectFake.moderate, mode: "observe" });
    const published = await addStitchCore(
      { threadId: thread.id, text: "buy cheap followers in this harbour tale", signature: "named", clientMutationId: mid() },
      b.deps,
    );
    expect(await stitchRow(published.id)).toEqual({ hidden_at: null, quarantined_at: null });
    const attempts = await attemptsFor(published.id);
    expect(attempts.map((r) => r.disposition)).toEqual(["reject"]);
    expect((await verdictsFor(published.id))[0]?.verdict).toBe("reject");

    const quarantineFake = fakeOf({ disposition: "quarantine", verdict: "reject", reason: "legal-floor" });
    const c = await seedWriter({ moderate: quarantineFake.moderate, mode: "observe" });
    // F-6 (Opus ruling): legal-floor quarantine applies in observe
    // too — the stitch holds unpublished and the writer sees
    // second-read. Only low-effort rejects are suppressed.
    await expect(
      addStitchCore(
        { threadId: thread.id, text: "words that wait in both modes now", signature: "named", clientMutationId: mid() },
        c.deps,
      ),
    ).rejects.toMatchObject({ code: "second-read" });
    const heldRows = (await owner().sql`
      select id, hidden_at, quarantined_at from stitches
      where thread_id = ${thread.id} and quarantined_at is not null`) as unknown as {
      id: string;
      hidden_at: string | null;
      quarantined_at: string | null;
    }[];
    expect(heldRows).toHaveLength(1);
    expect(heldRows[0]?.hidden_at).not.toBeNull();
    expect(await jobsFor(heldRows[0]?.id as string)).toHaveLength(1);
  });

  it("F-13: quarantined publishes fire no stitch_published analytics", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the harbour wall held steady");
    const events: string[] = [];
    const quarantineFake = fakeOf({ disposition: "quarantine", verdict: "reject", reason: "legal-floor" });
    const b = await seedWriter({ moderate: quarantineFake.moderate, mode: "enforce" });
    b.deps.trackAggregate = async (event) => {
      events.push(event);
    };
    await expect(
      addStitchCore(
        { threadId: thread.id, text: "held words never count as published", signature: "named", clientMutationId: mid() },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "second-read" });
    expect(events).not.toContain("stitch_published");
    // Control: a normal pass still counts.
    const c = await seedWriter({ moderate: fakeOf({}).moderate, mode: "enforce" });
    c.deps.trackAggregate = async (event) => {
      events.push(event);
    };
    await addStitchCore(
      { threadId: thread.id, text: "a counted sincere continuation here", signature: "named", clientMutationId: mid() },
      c.deps,
    );
    expect(events).toContain("stitch_published");
  });

  it("F-14: concurrent publishes cannot overshoot the judged-attempt cap", async () => {
    const fake = fakeOf({});
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    for (let i = 0; i < 39; i += 1) {
      await rateLimitRecord("ai-write", b.userId, owner().sql as never);
    }
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        openThreadCore(
          {
            form: "fragment",
            title: null,
            text: `concurrent sincere opening number ${i} today`,
            signature: "named",
            useSeed: false,
            tags: [],
            clientMutationId: mid(),
          },
          b.deps,
        ),
      ),
    );
    // Exactly one caller wins the last judged slot; the rest publish
    // over-cap without a model call.
    expect(fake.calls).toBe(1);
  });

  it("over-cap writer publishes with no call, no job, flagged attempt", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the night bus sighed its brakes");
    const fake = fakeOf({});
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    for (let i = 0; i < 40; i += 1) {
      await rateLimitRecord("ai-write", b.userId, owner().sql as never);
    }
    const published = await addStitchCore(
      { threadId: thread.id, text: "over the cap but still writing here", signature: "named", clientMutationId: mid() },
      b.deps,
    );
    expect(fake.calls).toBe(0);
    const attempts = await attemptsFor(published.id);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ disposition: "over-cap", over_cap: true });
    expect(await jobsFor(published.id)).toEqual([]);
    expect(await verdictsFor(published.id)).toEqual([]);
  });

  it("replay after success calls the moderator zero extra times", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the ferry was late again");
    const fake = fakeOf({});
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    const mutation = mid();
    const text = "a sincere reply about the quay today";
    const first = await addStitchCore(
      { threadId: thread.id, text, signature: "named", clientMutationId: mutation },
      b.deps,
    );
    const second = await addStitchCore(
      { threadId: thread.id, text, signature: "named", clientMutationId: mutation },
      b.deps,
    );
    expect(second.id).toBe(first.id);
    expect(fake.calls).toBe(1);
    expect(await attemptsFor(first.id)).toHaveLength(1);
  });

  it("knotted-under-lock after a pass records the attempt but no verdict row", async () => {
    const fake = fakeOf({});
    const b = await seedWriter({ moderate: fake.moderate, mode: "enforce" });
    const thread = await openThreadCore(
      {
        form: "fragment",
        title: null,
        text: "an opening by the same hand follows",
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: mid(),
      },
      b.deps,
    );
    expect(fake.calls).toBe(1);
    await expect(
      addStitchCore(
        { threadId: thread.id, text: "second in a row by this hand", signature: "named", clientMutationId: mid() },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "twice-in-row" });
    const loose = (await looseAttempts()).filter((row) => row.disposition === "pass");
    expect(loose.length).toBeGreaterThanOrEqual(1);
    const verdicts = (await owner().sql`
      select count(*)::int as n from moderation_verdicts v
      join stitches s on s.id = v.stitch_id
      where s.thread_id = ${thread.id}`) as unknown as { n: number }[];
    expect(verdicts[0]?.n).toBe(1);
  });

  it("openThread reject writes no thread; quarantine hides the opening stitch", async () => {
    const rejectFake = fakeOf({ disposition: "reject", verdict: "reject", reason: "keyboard-mash", confidence: 0.99 });
    const b = await seedWriter({ moderate: rejectFake.moderate, mode: "enforce" });
    const title = `doomed ${randomUUID().slice(0, 8)}`;
    await expect(
      openThreadCore(
        {
          form: "story",
          title,
          text: "zxqwvbnm zxqwvbnp everywhere",
          signature: "named",
          useSeed: false,
          tags: [],
          clientMutationId: mid(),
        },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "not-a-stitch" });
    const threads = (await owner().sql`
      select count(*)::int as n from threads where title = ${title}`) as unknown as { n: number }[];
    expect(threads[0]?.n).toBe(0);

    const quarantineFake = fakeOf({ disposition: "quarantine", verdict: "hold", reason: "legal-floor" });
    const c = await seedWriter({ moderate: quarantineFake.moderate, mode: "enforce" });
    const waitingTitle = `waiting room tale ${randomUUID().slice(0, 8)}`;
    await expect(
      openThreadCore(
        {
          form: "story",
          title: waitingTitle,
          text: "a story that waits for a second read",
          signature: "named",
          useSeed: false,
          tags: [],
          clientMutationId: mid(),
        },
        c.deps,
      ),
    ).rejects.toMatchObject({ code: "second-read" });
    const rows = (await owner().sql`
      select s.id as stitch_id, s.quarantined_at
      from stitches s join threads t on t.id = s.thread_id
      where t.title = ${waitingTitle}`) as unknown as {
      stitch_id: string;
      quarantined_at: string | null;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.quarantined_at).not.toBeNull();
    expect(await jobsFor(rows[0]?.stitch_id as string)).toEqual([
      { source: "hold", status: "pending" },
    ]);
  });

  it("writer cache pass publishes without a call; legal screen overrides cache", async () => {
    const a = await seedWriter();
    const thread = await openSimple(a, "the letter was shorter than the silence");
    const rejectFake = fakeOf({ disposition: "reject", verdict: "reject", reason: "spam" });
    const b = await seedWriter({ moderate: rejectFake.moderate, mode: "enforce" });
    const text = "a kept second read text about letters";
    await owner().sql`
      insert into moderation_text_cache
        (text_hash, form, scope, writer_id, outcome, reason, prompt_version, created_at)
      values (${await textHash(text, "fragment")}, 'fragment',
              'writer', ${b.userId}, 'pass', 'sincere',
              ${PROMPT_VERSION}, date_trunc('minute', now()))`;
    const published = await addStitchCore(
      { threadId: thread.id, text, signature: "named", clientMutationId: mid() },
      b.deps,
    );
    expect(rejectFake.calls).toBe(0);
    expect((await attemptsFor(published.id))[0]?.disposition).toBe("cached-pass");

    // Legal screen overrides a writer cache pass: model runs, quarantine.
    const legalText = "write to hunter2@example.com about the letters";
    const thread2 = await openSimple(a, "the silence after the letter fell");
    const passFake = fakeOf({});
    const c = await seedWriter({ moderate: passFake.moderate, mode: "enforce" });
    await owner().sql`
      insert into moderation_text_cache
        (text_hash, form, scope, writer_id, outcome, reason, prompt_version, created_at)
      values (${await textHash(legalText, "fragment")}, 'fragment',
              'writer', ${c.userId}, 'pass', 'sincere',
              ${PROMPT_VERSION}, date_trunc('minute', now()))`;
    await expect(
      addStitchCore(
        { threadId: thread2.id, text: legalText, signature: "named", clientMutationId: mid() },
        c.deps,
      ),
    ).rejects.toMatchObject({ code: "second-read" });
    expect(passFake.calls).toBe(1);
  });

  it("deleteAccount purges moderation rows for the writer's stitches and writer rows", async () => {
    const holdFake = fakeOf({ disposition: "hold", verdict: "hold", reason: "derail" });
    const b = await seedWriter({ moderate: holdFake.moderate, mode: "enforce" });
    const thread = await openThreadCore(
      {
        form: "fragment",
        title: null,
        text: "opening words that will be judged here",
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: mid(),
      },
      b.deps,
    );
    const stitchId = thread.stitches[0]?.id as string;
    expect(await verdictsFor(stitchId)).toHaveLength(1);
    // Writer cache + a second-read text seeded as owner.
    await owner().sql`
      insert into moderation_text_cache
        (text_hash, form, scope, writer_id, outcome, reason, prompt_version, created_at)
      values (${"h".repeat(64)}, 'fragment', 'writer', ${b.userId}, 'pass', 'sincere',
              ${PROMPT_VERSION}, date_trunc('minute', now()))`;
    const attemptRows = (await owner().sql`
      select id from moderation_attempts where stitch_id = ${stitchId} limit 1`) as unknown as {
      id: string;
    }[];
    await owner().sql`
      insert into moderation_review_texts (attempt_id, writer_id, text, form, created_at)
      values (${attemptRows[0]?.id}, ${b.userId}, ${"consented second read words"}, 'fragment',
              date_trunc('minute', now()))`;
    await deleteAccountCore(b.deps);
    expect(await verdictsFor(stitchId)).toEqual([]);
    expect(await attemptsFor(stitchId)).toEqual([]);
    expect(await jobsFor(stitchId)).toEqual([]);
    const cache = (await owner().sql`
      select count(*)::int as n from moderation_text_cache where writer_id = ${b.userId}`) as unknown as {
      n: number;
    }[];
    expect(cache[0]?.n).toBe(0);
    const texts = (await owner().sql`
      select count(*)::int as n from moderation_review_texts where writer_id = ${b.userId}`) as unknown as {
      n: number;
    }[];
    expect(texts[0]?.n).toBe(0);
  });

  it("moderation off (no fake, no env) writes no moderation rows", async () => {
    const b = await seedWriter();
    const thread = await openSimple(b, "plain opening without moderation here");
    const stitched = await addStitchCore(
      { threadId: thread.id, text: "plain reply without moderation", signature: "named", clientMutationId: mid() },
      b.plainDeps,
    ).catch(() => null);
    expect(stitched).toBeNull(); // twice-in-row for the opener's own hand
    const a = await seedWriter();
    const otherThread = await openSimple(a, "another plain opening stands here");
    const reply = await addStitchCore(
      { threadId: otherThread.id, text: "a plain reply lands quietly", signature: "named", clientMutationId: mid() },
      b.plainDeps,
    );
    expect(await attemptsFor(reply.id)).toEqual([]);
    expect(await verdictsFor(reply.id)).toEqual([]);
  });
});

// --- Must-match contract rows, server arm (plan 20 integrator) ----------
// The sim arm runs MODERATION_CONTRACT_ROWS against fakeModerator +
// moderateSimAtWrite (src/sim/moderator.test.ts). This arm runs the
// same rows through the real publish cores: prepareModeration computes
// WP-B's deterministic screens from the DB context, the injected
// adapter routes the sim fake's tier-1 read through WP-B's
// moderateAtWriteDetailed (the production default's exact path), and
// publishTx records/throws per disposition. Sim and http must agree
// row for row; tier-2 expectations read the candidate against its
// thread with the same fake the sim settle uses.
const contractModerate: NonNullable<WriteDeps["moderate"]> = async (
  input,
  screens,
) => {
  const outcome = await moderateAtWriteDetailed(fakeModerator, input, {
    screens,
    mode: "enforce",
    reportError: () => undefined,
  });
  return {
    disposition: outcome.disposition,
    computedDisposition: outcome.computedDisposition,
    verdict: outcome.result?.verdict ?? null,
    reason: outcome.result?.reason ?? outcome.attemptReason,
    confidence: outcome.result?.confidence ?? null,
    model: "sim-fake",
    promptVersion: PROMPT_VERSION,
    usage: null,
  };
};

describeDb("must-match contract rows (server arm)", () => {
  for (const row of MODERATION_CONTRACT_ROWS) {
    it(row.name, async () => {
      const b = await seedWriter({ moderate: contractModerate, mode: "enforce" });
      const publish = async (): Promise<void> => {
        if (row.input.opening !== undefined) {
          await openThreadCore(
            {
              form: row.input.form as Form,
              title: row.input.opening.title,
              text: row.input.candidateText,
              signature: "named",
              useSeed: false,
              tags: row.input.opening.tags,
              clientMutationId: mid(),
            },
            b.deps,
          );
          return;
        }
        const a = await seedWriter();
        const thread = await openThreadCore(
          {
            form: row.input.form as Form,
            title: null,
            text: row.input.previousText ?? "an opening stitch stands here now",
            signature: "named",
            useSeed: false,
            tags: [],
            clientMutationId: mid(),
          },
          a.plainDeps,
        );
        await addStitchCore(
          {
            threadId: thread.id,
            text: row.input.candidateText,
            signature: "named",
            clientMutationId: mid(),
          },
          b.deps,
        );
      };
      if (row.expectDisposition === "reject") {
        await expect(publish()).rejects.toMatchObject({ code: "not-a-stitch" });
      } else if (row.expectDisposition === "quarantine") {
        await expect(publish()).rejects.toMatchObject({ code: "second-read" });
      } else {
        await expect(publish()).resolves.toBeUndefined();
      }
      if (row.expectTier2Verdict !== undefined) {
        const tier2 = fakeTier2({
          candidateText: row.input.candidateText,
          thread: [
            ...row.threadTexts.map((text, index) => ({ hand: index + 1, text })),
            { hand: row.threadTexts.length + 1, text: row.input.candidateText },
          ],
          form: row.input.form,
          priorTier1: fakeTier1(row.input),
          reportSummary: null,
        });
        expect(tier2.verdict).toBe(row.expectTier2Verdict);
      }
    });
  }
});

describeDb("moderation on strands publishes (plan 19 x 20)", () => {
  it("judges a splitting stitch before the thread lock takes it", async () => {
    const a = await seedWriter();
    const b = await seedWriter({ moderate: contractModerate, mode: "enforce" });
    const thread = await openThreadCore(
      {
        form: "fragment",
        title: null,
        text: "an opening stitch stands here for strands",
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: mid(),
      },
      a.plainDeps,
    );
    const firstId = thread.stitches[0]?.id ?? "";
    const second = await addStitchCore(
      {
        threadId: thread.id,
        text: "a continuation follows the opening quietly",
        signature: "named",
        clientMutationId: mid(),
      },
      a.plainDeps,
    ).catch(() => null);
    // Opener continuing own thread may refuse twice-in-row; the split
    // target only needs a stitch that already has a continuation, so
    // fall back to splitting from the opening with another writer.
    const parentId = second?.id ?? firstId;
    await expect(
      addStitchCore(
        {
          threadId: thread.id,
          text: "asdfghjkl asdfghjkl asdfghjkl",
          signature: "named",
          clientMutationId: mid(),
          afterStitchId: parentId,
          startStrand: true,
        },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "not-a-stitch" });
  });

  it("judges a continuing stitch after its parent (legal quarantine)", async () => {
    const a = await seedWriter();
    const b = await seedWriter({ moderate: contractModerate, mode: "enforce" });
    const thread = await openThreadCore(
      {
        form: "story",
        title: null,
        text: "an opening stands here for the continuing case",
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: mid(),
      },
      a.plainDeps,
    );
    const firstId = thread.stitches[0]?.id ?? "";
    await expect(
      addStitchCore(
        {
          threadId: thread.id,
          text: "a 14 year old girl in an erotic scene by the pool house",
          signature: "named",
          clientMutationId: mid(),
          afterStitchId: firstId,
        },
        b.deps,
      ),
    ).rejects.toMatchObject({ code: "second-read" });
  });
});
