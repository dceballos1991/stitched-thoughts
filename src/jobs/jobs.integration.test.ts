import { createHash, randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { GET as statsRoute } from "@/app/api/cron/stats/route";
import { runCleanupAuthJob } from "./cleanup-auth";
import { runIdleExpiryJob } from "./idle-expiry";
import { runPruneNotificationsJob } from "./prune-notifications";
import { runRankJob } from "./rank";
import { runJob } from "./run-job";
import { runSeedJob } from "./seed";
import { seedEntryForDate } from "./seed-words";
import { runStatsSnapshotJob } from "./stats-snapshot";
import { getWriterProfilePage } from "@/lib/reads/profile";

// Plan 09 integration suite (local Postgres via the plan 01 harness):
// double-run idempotence, frozen-boundary exclusion, hand-computed
// snapshot counts, rank dirty-only + decile bands, retention purges at
// their stated edges, advisory-lock skip, and the route secret gate.
// Integration files share one database in parallel workers, so every
// fixture id is unique and cleanup deletes only this suite's rows (the
// reads/auth suites' pattern — never TRUNCATE). Fixtures are written as
// the owner; jobs under test run as app_runtime (harness DATABASE_URL)
// on dedicated single-connection clients.

const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return process.env.DATABASE_MIGRATION_URL?.trim() || runtimeUrl();
}

let ownerClient: StitchedDbClient | null = null;
function owner(): StitchedDbClient {
  ownerClient ??= createDbClient(ownerUrl());
  return ownerClient;
}

async function withRuntime<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  const client = postgres(runtimeUrl(), { max: 1, prepare: false });
  try {
    return await fn(client);
  } finally {
    await client.end({ timeout: 2 }).catch(() => undefined);
  }
}

// Fixed run instant: boundary is 2026-01-02T00:00:00Z, as_of 2026-01-02.
const NOW = new Date("2026-01-02T00:01:00.000Z");
const DAY_MS = 86_400_000;
function daysAgoIso(days: number): string {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString();
}
const BUCKET_A = createHash("sha256").update("job09-rate-a").digest("hex");
const BUCKET_B = createHash("sha256").update("job09-rate-b").digest("hex");
const JOB_NAMES = [
  "stats",
  "seed",
  "rank",
  "cleanup-auth",
  "prune",
  "idle-expiry",
];

const MY_USERS = new Set<string>();
const MY_THREADS = new Set<string>();
const MY_STITCHES = new Set<string>();

function uid(label: string): string {
  const id = `job09-${label}-${randomUUID()}`;
  MY_USERS.add(id);
  return id;
}

function pen(label: string): string {
  return `${label}09-${randomUUID().slice(0, 8)}`;
}

async function reset(): Promise<void> {
  const sql = owner().sql;
  const users = [...MY_USERS];
  const threads = [...MY_THREADS];
  const stitches = [...MY_STITCHES];
  const todayKey = new Date().toISOString().slice(0, 10);
  if (stitches.length > 0) {
    await sql`DELETE FROM reports WHERE stitch_id = ANY(${stitches})`;
  }
  if (threads.length > 0) {
    await sql`DELETE FROM notifications WHERE thread_id = ANY(${threads})`;
    await sql`DELETE FROM keeps WHERE thread_id = ANY(${threads})`;
    await sql`DELETE FROM thread_tags WHERE thread_id = ANY(${threads})`;
    await sql`DELETE FROM stitches WHERE thread_id = ANY(${threads})`;
    await sql`DELETE FROM threads WHERE id = ANY(${threads})`;
  }
  await sql`DELETE FROM job_runs WHERE job = ANY(${JOB_NAMES})`;
  // public_stats_snapshots rows are delete-proof by design (02b
  // immutability trigger), so they are not cleaned up: rows are keyed by
  // this suite's unique user ids and stay inert in the throwaway DB.
  await sql`DELETE FROM tags_daily_counts WHERE as_of = '2026-01-02'`;
  await sql`DELETE FROM tags_daily_counts WHERE as_of = ${todayKey}`;
  await sql`
    DELETE FROM seeds
    WHERE lang = 'en' AND date BETWEEN '2025-12-31' AND '2026-01-04'`;
  await sql`DELETE FROM email_log WHERE dedupe_key LIKE 'job09-%'`;
  await sql`DELETE FROM email_suppressions WHERE email_hmac LIKE 'job09-%'`;
  // (audit_log rows are append-only by trigger; the one fixture row the
  // cleanup test inserts is left in place — see the snapshot note above.)
  await sql`
    DELETE FROM rate_limit_windows WHERE bucket_key = ANY(${[BUCKET_A, BUCKET_B]})`;
  await sql`DELETE FROM verification WHERE id LIKE 'job09-v-%'`;
  await sql`DELETE FROM tags WHERE name LIKE 'job09%'`;
  if (users.length > 0) {
    await sql`DELETE FROM keeps WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM notifications WHERE recipient_id = ANY(${users})`;
    await sql`DELETE FROM hand_marks WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM writer_profiles WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM session WHERE user_id = ANY(${users})`;
    // "user" rows are deliberately left behind: once a stats run has
    // written an (undeletable) snapshot for a fixture writer, the
    // snapshot FK RESTRICT blocks deleting the user row. Unique ids
    // make the leftovers inert in the throwaway DB.
  }
  MY_USERS.clear();
  MY_THREADS.clear();
  MY_STITCHES.clear();
}

async function insertUser(id: string): Promise<void> {
  await owner().sql`
    INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
    VALUES (${id}, ${id}, ${`${id}@example.test`}, true,
            '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')
  `;
}

async function makeWriter(
  penName: string | null,
  opts: { status?: string; currentHandMarkId?: string | null } = {},
): Promise<string> {
  const userId = uid("w");
  await insertUser(userId);
  const status = opts.status ?? "active";
  await owner().sql`
    INSERT INTO writer_profiles
      (user_id, pen_name, pen_name_skeleton, status, terms_version,
       age_attested_at, current_hand_mark_id, created_at, updated_at)
    VALUES (${userId}, ${penName}, ${`${userId}-skel`}, ${status},
            ${status === "deleted" ? null : "v1"},
            ${status === "deleted"
              ? null
              : "2025-01-01T00:00:00.000Z"},
            ${opts.currentHandMarkId ?? null},
            '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')
  `;
  return userId;
}

async function insertThread(opts: {
  createdAt: string;
  knottedAt?: string | null;
  hiddenAt?: string | null;
}): Promise<string> {
  const id = randomUUID();
  MY_THREADS.add(id);
  // word_count at the cap is kept (harmless), but isolation from
  // plan 06's golden open-feed candidates is now last_stitch_at
  // past the golden LATER (2026-06-20): plan 19's per-strand
  // fullness no longer reads the counter columns, and stitch_count
  // = 8 would trip the thread_tags freeze guard on reset deletes.
  // Jobs count stitch rows (rank derives last-activity from them);
  // the idle-expiry legs overwrite last_stitch_at explicitly.
  await owner().sql`
    INSERT INTO threads
      (id, form, lang, opener_hand_id, word_count, created_at,
       last_stitch_at, knotted_at, hidden_at)
    VALUES (${id}, 'story', 'en', ${randomUUID()}, 500, ${opts.createdAt},
            greatest(${opts.createdAt}::timestamptz, '2026-06-21T09:00:00Z'::timestamptz),
            ${opts.knottedAt ?? null},
            ${opts.hiddenAt ?? null})
  `;
  return id;
}

async function insertStitch(
  threadId: string,
  seq: number,
  opts: {
    signature: "named" | "anonymous";
    penName?: string | null;
    handMarkId?: string | null;
    createdAt: string;
    hiddenAt?: string | null;
  },
): Promise<string> {
  const id = randomUUID();
  MY_STITCHES.add(id);
  await owner().sql`
    INSERT INTO stitches
      (id, thread_id, hand_id, seq, signature, display_pen_name,
       hand_mark_id, text, word_count, grapheme_count, count_unit,
       created_at, hidden_at)
    VALUES (${id}, ${threadId}, ${randomUUID()}, ${seq}, ${opts.signature},
            ${opts.signature === "named" ? (opts.penName ?? null) : null},
            ${opts.signature === "named" ? (opts.handMarkId ?? null) : null},
            'fixture words here', 3, 16, 'word', ${opts.createdAt},
            ${opts.hiddenAt ?? null})
  `;
  return id;
}

async function insertKeep(
  userId: string,
  threadId: string,
  createdAt: string,
): Promise<void> {
  await owner().sql`
    INSERT INTO keeps (user_id, thread_id, created_at)
    VALUES (${userId}, ${threadId}, ${createdAt})
  `;
}

afterAll(async () => {
  await reset().catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

describeDb("plan 09 jobs", () => {
  beforeEach(reset);

  describe("stats snapshot", () => {
    async function seedStatsFixtures() {
      const anaPen = pen("ana");
      const benPen = pen("ben");
      const a = await makeWriter(anaPen);
      const b = await makeWriter(benPen);
      const c = await makeWriter(pen("cy"));
      const d = await makeWriter(null, { status: "deleted" });

      const t1 = await insertThread({ createdAt: "2026-01-01T09:00:00.000Z" });
      await insertStitch(t1, 1, {
        signature: "named",
        penName: anaPen,
        createdAt: "2026-01-01T10:00:00.000Z",
      });
      await insertStitch(t1, 2, {
        signature: "named",
        penName: benPen,
        createdAt: "2026-01-01T11:00:00.000Z",
      });
      await insertStitch(t1, 3, {
        signature: "anonymous",
        createdAt: "2026-01-01T12:00:00.000Z",
      });
      for (const [index, tag] of ["job09x", "job09y"].entries()) {
        await owner().sql`INSERT INTO tags (name) VALUES (${tag})`;
        await owner().sql`
          INSERT INTO thread_tags (thread_id, tag_id, position)
          VALUES (${t1}, ${tag}, ${index})`;
      }

      // Hidden named stitch: invisible to the snapshot predicate.
      const t2 = await insertThread({ createdAt: "2026-01-01T09:30:00.000Z" });
      await insertStitch(t2, 1, {
        signature: "named",
        penName: anaPen,
        createdAt: "2026-01-01T10:00:00.000Z",
        hiddenAt: "2026-01-01T13:00:00.000Z",
      });

      // Thread and stitch after the boundary minute: excluded everywhere.
      const t3 = await insertThread({ createdAt: "2026-01-02T00:05:00.000Z" });
      await insertStitch(t3, 1, {
        signature: "named",
        penName: anaPen,
        createdAt: "2026-01-02T00:05:00.000Z",
      });
      await owner().sql`INSERT INTO tags (name) VALUES ('job09z')`;
      await owner().sql`
        INSERT INTO thread_tags (thread_id, tag_id, position)
        VALUES (${t3}, 'job09z', 0)`;

      await insertKeep(b, t1, "2026-01-01T15:00:00.000Z");
      await insertKeep(c, t1, "2026-01-01T16:00:00.000Z");
      await insertKeep(a, t1, "2026-01-01T17:00:00.000Z"); // own keep
      await insertKeep(a, t2, "2026-01-01T18:00:00.000Z");
      await insertKeep(b, t3, "2026-01-02T00:06:00.000Z"); // post-boundary
      return { a, b, c, d, anaPen, benPen };
    }

    async function snapshotsFor(ids: string[]) {
      return (await owner().sql`
        SELECT user_id, as_of, threads_stitched, kept_count
        FROM public_stats_snapshots
        WHERE user_id = ANY(${ids}) AND as_of = '2026-01-02'
      `) as unknown as {
        user_id: string;
        as_of: string;
        threads_stitched: number;
        kept_count: number;
      }[];
    }

    it("computes frozen counts and tag rows, then a second run changes nothing", async () => {
      const { a, b, c, d } = await seedStatsFixtures();
      const first = await withRuntime((sql) => runStatsSnapshotJob(sql, NOW));
      expect(first.writers).toBeGreaterThanOrEqual(3);
      expect(first.snapshotsInserted).toBeGreaterThanOrEqual(3);

      const mine = await snapshotsFor([a, b, c, d]);
      const byId = new Map(mine.map((row) => [row.user_id, row]));
      // ana: only T1 counts (T2 hidden, T3 post-boundary); keeps by
      // ben+cy on T1 count, her own keep does not.
      expect(byId.get(a)).toEqual({
        user_id: a,
        as_of: "2026-01-02",
        threads_stitched: 1,
        kept_count: 2,
      });
      // ben: T1 named; keeps on T1 by ana+cy count toward ben (his own
      // post-boundary keep on T3 does not).
      expect(byId.get(b)).toEqual({
        user_id: b,
        as_of: "2026-01-02",
        threads_stitched: 1,
        kept_count: 2,
      });
      expect(byId.get(c)).toEqual({
        user_id: c,
        as_of: "2026-01-02",
        threads_stitched: 0,
        kept_count: 0,
      });
      expect(byId.has(d)).toBe(false); // deleted writer: no snapshot row

      const tagRows = (await owner().sql`
        SELECT tag, thread_count FROM tags_daily_counts
        WHERE as_of = '2026-01-02' AND tag LIKE 'job09%'
        ORDER BY tag
      `) as unknown as { tag: string; thread_count: number }[];
      expect(tagRows).toEqual([
        { tag: "job09x", thread_count: 1 },
        { tag: "job09y", thread_count: 1 },
      ]);

      await withRuntime((sql) => runStatsSnapshotJob(sql, NOW));
      expect(await snapshotsFor([a, b, c, d])).toEqual(mine);
    });

    it("profile parity: the 06 profile page serves the job-written snapshot verbatim", async () => {
      // Wave-2b integration: filled snapshot rows (this job) read back
      // through plan 06's profile loader must equal the frozen counts.
      const { anaPen } = await seedStatsFixtures();
      await withRuntime((sql) => runStatsSnapshotJob(sql, NOW));
      const page = await withRuntime((sql) =>
        getWriterProfilePage(
          anaPen,
          { kind: "signed-out", readLanguages: ["en"] },
          undefined,
          { sql, now: NOW },
        ),
      );
      expect(page.profile?.penName).toBe(anaPen);
      expect(page.profile?.publicStats).toEqual({
        threadsStitched: 1,
        keptCount: 2,
        asOf: "2026-01-02",
      });
    });

    it("a pre-inserted row survives a restart-from-beginning run untouched", async () => {
      const { a, b, c } = await seedStatsFixtures();
      // Simulate a mid-run kill: first writer's row already written.
      await owner().sql`
        INSERT INTO public_stats_snapshots
          (user_id, as_of, threads_stitched, kept_count)
        VALUES (${a}, '2026-01-02', 99, 99)
      `;
      await withRuntime((sql) => runStatsSnapshotJob(sql, NOW));
      const mine = await snapshotsFor([a, b, c]);
      const byId = new Map(mine.map((row) => [row.user_id, row]));
      expect(byId.get(a)?.threads_stitched).toBe(99);
      expect(byId.get(a)?.kept_count).toBe(99);
      expect(byId.get(b)?.kept_count).toBe(2);
      expect(byId.get(c)?.kept_count).toBe(0);
    });
  });

  describe("seed job", () => {
    it("upserts the +/-2 day window and is idempotent on rerun", async () => {
      const first = await withRuntime((sql) => runSeedJob(sql, NOW));
      expect(first).toEqual({ attempted: 5, inserted: 5 });
      const rows = (await owner().sql`
        SELECT date, lang, word, gloss FROM seeds
        WHERE lang = 'en'
          AND date BETWEEN '2025-12-31' AND '2026-01-04'
        ORDER BY date
      `) as unknown as {
        date: string;
        lang: string;
        word: string;
        gloss: string | null;
      }[];
      expect(rows).toHaveLength(5);
      for (const row of rows) {
        const expected = seedEntryForDate(
          "en",
          new Date(`${row.date}T00:00:00.000Z`),
        );
        expect(row.lang).toBe("en");
        expect(row.word).toBe(expected?.word);
        expect(row.gloss).toBe(expected?.gloss);
      }
      const second = await withRuntime((sql) => runSeedJob(sql, NOW));
      expect(second.inserted).toBe(0);
    });
  });

  describe("rank job", () => {
    it("recomputes dirty threads from frozen inputs and leaves clean rows untouched", async () => {
      const anaPen = pen("ana");
      const benPen = pen("ben");
      await makeWriter(anaPen);
      await makeWriter(benPen);
      const k0 = uid("k");
      const k1 = uid("k");
      const k2 = uid("k");
      for (const id of [k0, k1, k2]) {
        await insertUser(id);
      }

      // R1: 3 stitches before boundary (latest 12h before), 2 keeps
      // before, 1 keep after the boundary minute (excluded).
      const r1 = await insertThread({ createdAt: "2026-01-01T09:00:00.000Z" });
      await insertStitch(r1, 1, {
        signature: "named",
        penName: anaPen,
        createdAt: "2026-01-01T10:00:00.000Z",
      });
      await insertStitch(r1, 2, {
        signature: "named",
        penName: benPen,
        createdAt: "2026-01-01T11:00:00.000Z",
      });
      await insertStitch(r1, 3, {
        signature: "named",
        penName: anaPen,
        createdAt: "2026-01-01T12:00:00.000Z",
      });
      await insertKeep(k0, r1, "2026-01-01T15:00:00.000Z");
      await insertKeep(k1, r1, "2026-01-01T16:00:00.000Z");
      await insertKeep(k2, r1, "2026-01-02T00:05:00.000Z");

      // R2: latest stitch exactly 168h before the boundary -> recency 0.
      const r2 = await insertThread({ createdAt: "2025-12-26T00:00:00.000Z" });
      await insertStitch(r2, 1, {
        signature: "named",
        penName: anaPen,
        createdAt: "2025-12-26T00:00:00.000Z",
      });

      // R3: no stitch before the boundary -> recency 0, continuations 0.
      const r3 = await insertThread({ createdAt: "2026-01-01T08:00:00.000Z" });
      await insertStitch(r3, 1, {
        signature: "named",
        penName: benPen,
        createdAt: "2026-01-02T00:05:00.000Z",
      });
      await insertKeep(k0, r3, "2026-01-01T20:00:00.000Z");

      // Clean thread: preset internal values must survive untouched.
      const clean = await insertThread({ createdAt: "2026-01-01T08:00:00.000Z" });
      await owner().sql`
        UPDATE threads SET rank_score = 42, rank_band = 3, rank_dirty = false
        WHERE id = ${clean}`;

      const readMine = async () => {
        const rows = (await owner().sql`
          SELECT id, rank_score, rank_band, rank_dirty FROM threads
          WHERE id = ANY(${[r1, r2, r3, clean]})
        `) as unknown as {
          id: string;
          rank_score: number;
          rank_band: number;
          rank_dirty: boolean;
        }[];
        return new Map(rows.map((row) => [row.id, row]));
      };

      const stats = await withRuntime((sql) => runRankJob(sql, NOW));
      expect(stats.evaluated).toBeGreaterThanOrEqual(3);
      expect(stats.updated).toBe(stats.evaluated);

      const byId = await readMine();
      // R1: 2*3 + 2*2 + (1 - 12/168)*2; post-boundary keep excluded.
      expect(byId.get(r1)?.rank_score).toBeCloseTo(6 + 4 + (1 - 12 / 168) * 2);
      expect(byId.get(r2)?.rank_score).toBe(0);
      expect(byId.get(r3)?.rank_score).toBe(3);
      expect(byId.get(r1)?.rank_dirty).toBe(false);
      expect(byId.get(r2)?.rank_dirty).toBe(false);
      expect(byId.get(r3)?.rank_dirty).toBe(false);
      // Bands are deciles of the whole dirty set (shared DB, other
      // suites' threads included), so assert ordering, not absolutes:
      // higher score never lands in a lower band than a lower score.
      const band = (id: string) => byId.get(id)?.rank_band ?? -1;
      expect(band(r2)).toBeLessThanOrEqual(band(r3));
      expect(band(r3)).toBeLessThanOrEqual(band(r1));
      expect(band(r1)).toBeLessThanOrEqual(9);
      expect(byId.get(clean)).toMatchObject({
        rank_score: 42,
        rank_band: 3,
        rank_dirty: false,
      });

      const before = await readMine();
      await withRuntime((sql) => runRankJob(sql, NOW));
      expect(await readMine()).toEqual(before);
    });
  });

  describe("cleanup-auth retention", () => {
    it("purges at the stated edges and never touches protected rows", async () => {
      const anaPen = pen("ana");
      const writerId = await makeWriter(anaPen);
      const keeperId = uid("keeper");
      await insertUser(keeperId);

      const thread = await insertThread({ createdAt: "2025-01-01T09:00:00.000Z" });
      const stitchId = await insertStitch(thread, 1, {
        signature: "named",
        penName: anaPen,
        createdAt: "2025-01-01T10:00:00.000Z",
      });

      const sessionOld = `job09-s-${randomUUID()}`;
      const sessionLive = `job09-s-${randomUUID()}`;
      await owner().sql`
        INSERT INTO session (id, user_id, token, expires_at)
        VALUES (${sessionOld}, ${writerId}, ${`tok-${sessionOld}`},
                '2025-12-01T00:00:00.000Z'),
               (${sessionLive}, ${writerId}, ${`tok-${sessionLive}`},
                '2027-01-01T00:00:00.000Z')`;
      await owner().sql`
        INSERT INTO verification (id, identifier, value, expires_at)
        VALUES (${`job09-v-${randomUUID()}`}, 'a@example.test', 'x',
                '2025-12-01T00:00:00.000Z'),
               (${`job09-v-${randomUUID()}`}, 'b@example.test', 'x',
                '2027-01-01T00:00:00.000Z')`;
      await owner().sql`
        INSERT INTO email_log (template_key, dedupe_key, email_hmac, status, created_at)
        VALUES ('k', ${`job09-${randomUUID()}`}, 'h29', 'sent', ${daysAgoIso(29)}),
               ('k', ${`job09-${randomUUID()}`}, 'h31', 'sent', ${daysAgoIso(31)})`;
      await owner().sql`
        INSERT INTO job_runs (job, status, started_at)
        VALUES ('stats', 'ok', ${daysAgoIso(89)}),
               ('stats', 'ok', ${daysAgoIso(91)})`;
      await owner().sql`
        INSERT INTO rate_limit_windows (limiter, bucket_key, window_start, expires_at, hits)
        VALUES ('test-limit', ${BUCKET_A}, ${daysAgoIso(3)},
                ${new Date(NOW.getTime() - 3_600_000).toISOString()}, 1),
               ('test-limit', ${BUCKET_B}, ${daysAgoIso(3)},
                ${new Date(NOW.getTime() + DAY_MS).toISOString()}, 1)`;
      const report = async (status: string, days: number): Promise<string> => {
        const id = randomUUID();
        await owner().sql`
          INSERT INTO reports (id, reporter_id, stitch_id, reason_code, status, created_at)
          VALUES (${id}, ${keeperId}, ${stitchId}, 'unspecified', ${status}, ${daysAgoIso(days)})`;
        return id;
      };
      const dismissedOld = await report("dismissed", 91);
      const actionedOld = await report("actioned", 91);
      const openOld = await report("open", 91);
      const dismissedNew = await report("dismissed", 10);

      // Hand-mark versions: old unpinned deleted; pinned/current/recent kept.
      const markUser = uid("mark");
      await insertUser(markUser);
      const markOld = randomUUID();
      const markPinned = randomUUID();
      const markCurrent = randomUUID();
      const markRecent = randomUUID();
      const insertMark = async (
        id: string,
        version: number,
        createdAt: string,
      ) => {
        await owner().sql`
          INSERT INTO hand_marks (id, user_id, version, width, height, strokes, created_at, updated_at)
          VALUES (${id}, ${markUser}, ${version}, 100, 50, '[[]]'::jsonb, ${createdAt}, ${createdAt})`;
      };
      await insertMark(markOld, 1, daysAgoIso(31));
      await insertMark(markPinned, 2, daysAgoIso(31));
      await insertMark(markCurrent, 3, daysAgoIso(31));
      await insertMark(markRecent, 4, daysAgoIso(1));
      // The current pointer lives on markUser's own profile.
      await owner().sql`
        INSERT INTO writer_profiles
          (user_id, pen_name, pen_name_skeleton, status, terms_version,
           age_attested_at, current_hand_mark_id, created_at, updated_at)
        VALUES (${markUser}, ${pen("marker")}, ${`${markUser}-skel`}, 'active',
                'v1', '2025-01-01T00:00:00.000Z', ${markCurrent},
                '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')`;
      await insertStitch(thread, 2, {
        signature: "named",
        penName: anaPen,
        handMarkId: markPinned,
        createdAt: "2025-01-01T11:00:00.000Z",
      });

      await owner().sql`
        INSERT INTO email_suppressions (email_hmac, reason, created_at)
        VALUES (${`job09-sup-${randomUUID()}`}, 'bounce', ${daysAgoIso(400)})`;
      await owner().sql`
        INSERT INTO audit_log (actor_type, action, entity_type, data, created_at)
        VALUES ('system', 'job09-fixture', 'fixture', '{}'::jsonb, ${daysAgoIso(400)})`;

      const stats = await withRuntime((sql) => runCleanupAuthJob(sql, NOW));
      expect(stats.sessionsDeleted).toBe(1);
      expect(stats.verificationsDeleted).toBe(1);
      expect(stats.emailLogDeleted).toBe(1);
      expect(stats.jobRunsDeleted).toBe(1);
      expect(stats.rateWindowsDeleted).toBe(1);
      expect(stats.reportsNulled).toBe(2);
      expect(stats.handMarkVersionsPruned).toBe(1);

      const countWhere = async (fragment: string) => {
        const rows = (await owner().sql.unsafe(
          `SELECT COUNT(*)::int AS n ${fragment}`,
        )) as unknown as { n: number }[];
        return rows[0]?.n;
      };
      expect(
        await countWhere(`FROM session WHERE user_id = '${writerId}'`),
      ).toBe(1);
      expect(
        await countWhere(`FROM verification WHERE id LIKE 'job09-v-%'`),
      ).toBe(1);
      expect(
        await countWhere(`FROM email_log WHERE dedupe_key LIKE 'job09-%'`),
      ).toBe(1);
      expect(
        await countWhere(`FROM job_runs WHERE job = 'stats'`),
      ).toBe(1);
      expect(
        await countWhere(
          `FROM rate_limit_windows WHERE bucket_key IN ('${BUCKET_A}', '${BUCKET_B}')`,
        ),
      ).toBe(1);
      const reports = (await owner().sql`
        SELECT id, reporter_id FROM reports
        WHERE stitch_id = ${stitchId}
      `) as unknown as { id: string; reporter_id: string | null }[];
      const byId = new Map(reports.map((row) => [row.id, row.reporter_id]));
      expect(byId.get(dismissedOld)).toBeNull();
      expect(byId.get(actionedOld)).toBeNull();
      expect(byId.get(openOld)).toBe(keeperId);
      expect(byId.get(dismissedNew)).toBe(keeperId);
      const marks = (await owner().sql`
        SELECT id FROM hand_marks WHERE user_id = ${markUser}
      `) as unknown as { id: string }[];
      expect(new Set(marks.map((row) => row.id))).toEqual(
        new Set([markPinned, markCurrent, markRecent]),
      );
      expect(
        await countWhere(`FROM email_suppressions WHERE email_hmac LIKE 'job09-%'`),
      ).toBe(1);
      expect(
        await countWhere(`FROM audit_log WHERE action = 'job09-fixture'`),
      ).toBe(1);
    });
  });

  describe("prune-notifications and idle-expiry", () => {
    it("deletes only read notifications older than 12 months", async () => {
      const recipient = uid("n");
      await insertUser(recipient);
      const thread = await insertThread({ createdAt: "2025-01-01T09:00:00.000Z" });
      const readOld = new Date(NOW);
      readOld.setUTCFullYear(readOld.getUTCFullYear() - 1);
      readOld.setUTCDate(readOld.getUTCDate() - 30);
      await owner().sql`
        INSERT INTO notifications (recipient_id, kind, thread_id, read_at, created_at)
        VALUES (${recipient}, 'moderation', ${thread}, ${readOld.toISOString()},
                ${readOld.toISOString()}),
               (${recipient}, 'moderation', ${thread}, ${daysAgoIso(1)},
                ${daysAgoIso(1)}),
               (${recipient}, 'moderation', ${thread}, NULL, ${daysAgoIso(400)})`;
      const stats = await withRuntime((sql) =>
        runPruneNotificationsJob(sql, NOW),
      );
      expect(stats.notificationsDeleted).toBeGreaterThanOrEqual(1);
      const rows = (await owner().sql`
        SELECT COUNT(*)::int AS n FROM notifications
        WHERE recipient_id = ${recipient}
      `) as unknown as { n: number }[];
      expect(rows[0]?.n).toBe(2);
    });

    it("counts idle threads without knotting anything", async () => {
      const idle = await insertThread({ createdAt: daysAgoIso(30) });
      await owner().sql`
        UPDATE threads SET last_stitch_at = ${daysAgoIso(8)} WHERE id = ${idle}`;
      await insertThread({ createdAt: daysAgoIso(1) });
      const knotted = await insertThread({
        createdAt: daysAgoIso(30),
        knottedAt: daysAgoIso(20),
      });
      await owner().sql`
        UPDATE threads SET last_stitch_at = ${daysAgoIso(8)} WHERE id = ${knotted}`;

      const stats = await withRuntime((sql) => runIdleExpiryJob(sql, NOW));
      expect(stats.idleThreads).toBeGreaterThanOrEqual(1);
      const rows = (await owner().sql`
        SELECT knotted_at FROM threads WHERE id = ${idle}
      `) as unknown as { knotted_at: string | null }[];
      expect(rows[0]?.knotted_at).toBeNull();
    });
  });

  describe("run-job wrapper and cron route", () => {
    const SECRET = "integration-test-cron-secret-not-real";

    it("records a counts-only ok row", async () => {
      const anaPen = pen("ana");
      const a = await makeWriter(anaPen);
      const result = await withRuntime((sql) =>
        runJob({
          job: "stats",
          sql,
          now: NOW,
          work: (s) => runStatsSnapshotJob(s, NOW),
        }),
      );
      expect(result.status).toBe("ok");
      const rows = (await owner().sql`
        SELECT job, status, stats FROM job_runs WHERE job = 'stats'
      `) as unknown as { job: string; status: string; stats: object }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("ok");
      const statsJson = JSON.stringify(rows[0]?.stats);
      expect(statsJson).not.toContain(a);
      expect(statsJson).not.toContain("user_id");
      expect(statsJson).not.toContain(anaPen);
      expect(rows[0]?.stats).toMatchObject({ snapshotsInserted: expect.any(Number) });
    });

    it("records a failed row with counts-only stats when work throws", async () => {
      await expect(
        withRuntime((sql) =>
          runJob({
            job: "stats",
            sql,
            work: async () => {
              throw new Error("boom");
            },
          }),
        ),
      ).rejects.toThrow("boom");
      const rows = (await owner().sql`
        SELECT status, stats FROM job_runs WHERE job = 'stats'
      `) as unknown as { status: string; stats: object }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("failed");
      expect(JSON.stringify(rows[0]?.stats)).not.toContain("user_id");
    });

    it("skips without running work while another client holds the lock", async () => {
      const holder = postgres(runtimeUrl(), { max: 1, prepare: false });
      try {
        await holder`SELECT pg_try_advisory_lock(hashtext('stats'))`;
        const work = vi.fn(async () => ({ ran: 1 }));
        const result = await withRuntime((sql) =>
          runJob({ job: "stats", sql, work }),
        );
        expect(result).toEqual({ status: "skipped" });
        expect(work).not.toHaveBeenCalled();
      } finally {
        await holder`SELECT pg_advisory_unlock(hashtext('stats'))`.catch(
          () => undefined,
        );
        await holder.end({ timeout: 2 }).catch(() => undefined);
      }
    });

    it("route rejects wrong and query-string secrets with 401 and zero writes", async () => {
      const previous = process.env.CRON_SECRET;
      process.env.CRON_SECRET = SECRET;
      try {
        const wrong = await statsRoute(
          new Request("https://example.test/api/cron/stats", {
            headers: { authorization: "Bearer wrong" },
          }),
        );
        expect(wrong.status).toBe(401);
        const querySecret = await statsRoute(
          new Request("https://example.test/api/cron/stats?secret=x", {
            headers: { authorization: `Bearer ${SECRET}` },
          }),
        );
        expect(querySecret.status).toBe(401);
        const rows = (await owner().sql`
          SELECT COUNT(*)::int AS n FROM job_runs WHERE job = 'stats'
        `) as unknown as { n: number }[];
        expect(rows[0]?.n).toBe(0);

        const ok = await statsRoute(
          new Request("https://example.test/api/cron/stats", {
            headers: { authorization: `Bearer ${SECRET}` },
          }),
        );
        expect(ok.status).toBe(200);
        const body = (await ok.json()) as { ok: boolean; stats: object };
        expect(body.ok).toBe(true);
        expect(body.stats).toMatchObject({
          writers: expect.any(Number),
        });
      } finally {
        if (previous === undefined) {
          delete process.env.CRON_SECRET;
        } else {
          process.env.CRON_SECRET = previous;
        }
      }
    });
  });
});
