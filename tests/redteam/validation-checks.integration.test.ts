import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { normalizeTag, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { runCleanupAuthJob } from "@/jobs/cleanup-auth";
import { createResendMailer } from "@/lib/email/mailer";
import { canonicalEmail } from "@/lib/auth/canonical-email";
import { computeEmailHmac } from "@/lib/email/suppression";

// Plan 17 case 15 (S34/E18 DB validation backstops, end to end as
// app_runtime) + case 13 retention/HMAC arms (S25/S28/D-48): per-unit
// stitch caps, thread caps, title cap, and Cc/bidi controls are
// rejected by CHECK/trigger even when app validation is bypassed;
// email_log keys are server HMACs (never plain sha256(email), never a
// user_id column); aged rows purge per the D-48 retention table.
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;
const HMAC_KEY = "rt17-retention-hmac-key-32-plus-chars";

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
function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}
function minuteIso(d: Date): string {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString();
}

async function freshThread(): Promise<{ threadId: string; handId: string }> {
  const threadId = randomUUID();
  const handId = randomUUID();
  await owner().sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id, rank_dirty)
    values (${threadId}, 'fragment', null, 'en', null, ${handId}, false)`;
  return { threadId, handId };
}

async function insertStitchAsRuntime(args: {
  threadId: string;
  handId: string;
  seq?: number;
  signature?: string;
  penName?: string | null;
  text: string;
  wordCount: number;
  graphemeCount: number;
  countUnit: string;
}): Promise<void> {
  const signature = args.signature ?? "anonymous";
  await runtime().sql`
    insert into stitches
      (id, thread_id, hand_id, seq, signature, display_pen_name, hand_mark_id,
       text, word_count, grapheme_count, count_unit, created_at, hidden_at)
    values (${randomUUID()}, ${args.threadId}, ${args.handId}, ${args.seq ?? 1},
      ${signature}, ${signature === "named" ? (args.penName ?? "Probe Pen") : null}, null,
      ${args.text}, ${args.wordCount}, ${args.graphemeCount}, ${args.countUnit},
      date_trunc('minute', now()), null)`;
}

async function expectRejected(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toThrow();
}

describeDb("plan 17 case 15 validation backstops + retention (integration)", () => {
  it("S34: per-unit stitch caps reject as app_runtime (word 1..50, grapheme ≤400, char ≤120, char word_count 0)", async () => {
    const cases: { name: string; wordCount: number; graphemeCount: number; countUnit: string; text: string }[] = [
      { name: "word over 50", wordCount: 51, graphemeCount: 260, countUnit: "word", text: "too many words in one stitch here" },
      { name: "word zero", wordCount: 0, graphemeCount: 10, countUnit: "word", text: "zero counted words appear here" },
      { name: "word graphemes over 400", wordCount: 1, graphemeCount: 401, countUnit: "word", text: "one very long grapheme run" },
      { name: "char over 120", wordCount: 0, graphemeCount: 121, countUnit: "char", text: "字".repeat(10) },
      { name: "char with word_count", wordCount: 5, graphemeCount: 10, countUnit: "char", text: "字".repeat(5) },
    ];
    for (const c of cases) {
      const { threadId, handId } = await freshThread();
      await expectRejected(
        insertStitchAsRuntime({
          threadId, handId,
          text: c.text, wordCount: c.wordCount,
          graphemeCount: c.graphemeCount, countUnit: c.countUnit,
        }),
      );
    }
    // Positive control: an in-bounds stitch inserts cleanly.
    const ok = await freshThread();
    await insertStitchAsRuntime({
      threadId: ok.threadId, handId: ok.handId,
      text: "a perfectly ordinary stitch lands here", wordCount: 7,
      graphemeCount: 40, countUnit: "word",
    });
    const rows = (await owner().sql`
      select count(*)::int as n from stitches where thread_id = ${ok.threadId}`) as unknown as {
      n: number;
    }[];
    expect(rows[0]?.n).toBe(1);
  });

  it("S34: Cc controls (except tab/newline) and bidi controls reject in stitch text; tab/newline/ZWJ pass", async () => {
    const bad: { name: string; text: string }[] = [
      { name: "BEL", text: "bell\u0007 rings in text" },
      { name: "bidi override", text: "override\u202e text here" },
      { name: "Arabic letter mark", text: "mark\u061c text here" },
      { name: "DEL", text: "del\u007f char here" },
    ];
    for (const c of bad) {
      const { threadId, handId } = await freshThread();
      await expectRejected(
        insertStitchAsRuntime({
          threadId, handId, text: c.text,
          wordCount: 4, graphemeCount: 24, countUnit: "word",
        }),
      );
    }
    const ok = await freshThread();
    await insertStitchAsRuntime({
      threadId: ok.threadId, handId: ok.handId,
      text: "line one\nline\ttwo\u200d joined", wordCount: 5,
      graphemeCount: 30, countUnit: "word",
    });
  });

  it("S34: thread word/char caps, title length cap, and title controls reject as app_runtime", async () => {
    const { threadId } = await freshThread();
    // Plan 19: thread counters are whole-thread totals over at most
    // 3 strands (3 x per-strand 500 words / 1500 graphemes).
    await expectRejected(runtime().sql`
      update threads set word_count = 1501 where id = ${threadId}`);
    await expectRejected(runtime().sql`
      update threads set char_count = 4501 where id = ${threadId}`);
    await expectRejected(runtime().sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id)
      values (${randomUUID()}, 'fragment', ${"t".repeat(121)}, 'en', null, ${randomUUID()})`);
    await expectRejected(runtime().sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id)
      values (${randomUUID()}, 'fragment', ${"bad\u0007title"}, 'en', null, ${randomUUID()})`);
    await expectRejected(runtime().sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id)
      values (${randomUUID()}, 'fragment', ${"bad\u202etitle"}, 'en', null, ${randomUUID()})`);
    // Tags (DEFECT-17a resolved): tags.name carries the same controls
    // CHECK as titles, so the backstop holds even when normalizeTag
    // is bypassed; the app layer still refuses first.
    await expectRejected(runtime().sql`
      insert into tags (name) values (${`tag\u202e${uniq()}`})`);
    await expectRejected(runtime().sql`
      insert into tags (name) values (${`tag\u0007${uniq()}`})`);
    expect(normalizeTag(`tag\u202e${uniq()}`)).toBeNull();
    expect(normalizeTag(`tag\u0007${uniq()}`)).toBeNull();
    expect(normalizeTag(`plain${uniq()}`)).not.toBeNull();
    await runtime().sql`
      insert into tags (name) values (${`plain${uniq()}`})
      on conflict do nothing`;
  });

  it("S25: email_log is keyed by server HMAC (no user_id column, no plain sha256(email) at launch scale)", async () => {
    const columns = (await owner().sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'email_log'`) as unknown as {
      column_name: string;
    }[];
    expect(columns.map((c) => c.column_name)).not.toContain("user_id");
    expect(columns.map((c) => c.column_name)).toContain("email_hmac");
    const email = `hmacprobe-${uniq()}@example.test`;
    const mailer = createResendMailer({
      sql: runtime().sql,
      hmacKey: HMAC_KEY,
      transport: { send: async () => ({ id: `rt17-${uniq()}` }) },
    });
    const result = await mailer.sendMagicLink({
      to: email,
      url: `http://127.0.0.1:3200/sign-in/continue?token=rt17-${uniq()}`,
    });
    expect(result.sent).toBe(true);
    const expectedHmac = computeEmailHmac(canonicalEmail(email), HMAC_KEY);
    const plain = createHash("sha256").update(canonicalEmail(email), "utf8").digest("hex");
    const rows = (await owner().sql`
      select email_hmac from email_log where email_hmac = ${expectedHmac}`) as unknown as {
      email_hmac: string;
    }[];
    expect(rows).toHaveLength(1);
    const plainRows = (await owner().sql`
      select email_hmac from email_log where email_hmac = ${plain}`) as unknown as {
      email_hmac: string;
    }[];
    expect(plainRows).toEqual([]);
    // Launch-scale sweep: no stored value equals sha256 of any
    // fixture canonical email this suite minted.
    const all = (await owner().sql`
      select email_hmac from email_log limit 500`) as unknown as { email_hmac: string }[];
    const stored = new Set(all.map((r) => r.email_hmac));
    expect(stored.has(plain)).toBe(false);
    expect(stored.has(expectedHmac)).toBe(true);
  });

  it("D-48/S28/S30: retention purges delete aged rows and unlink dismissed reporters at 90 days", async () => {
    const now = new Date();
    const old30 = minuteIso(new Date(now.getTime() - 31 * 86_400_000));
    const old90 = minuteIso(new Date(now.getTime() - 91 * 86_400_000));
    const recent = minuteIso(new Date(now.getTime() - 3600_000));
    // email_log >30d purged; fresh row kept.
    await owner().sql`
      insert into email_log (dedupe_key, email_hmac, template_key, status, attempts, created_at)
      values (${`rt17-old-${uniq()}`}, ${randomUUID().replace(/-/g, "")}, 'magic-link', 'sent', 1, ${old30}::timestamptz),
             (${`rt17-new-${uniq()}`}, ${randomUUID().replace(/-/g, "")}, 'magic-link', 'sent', 1, ${recent}::timestamptz)`;
    // job_runs >90d purged.
    await owner().sql`
      insert into job_runs (job, status, started_at)
      values ('rt17probe', 'ok', ${old90}::timestamptz)`;
    // Expired rate windows purged (expires_at = window end + 48h).
    await owner().sql`
      insert into rate_limit_windows (limiter, bucket_key, window_start, expires_at, hits)
      values ('rt17-probe', ${createHash("sha256").update(uniq()).digest("hex")}, ${old90}::timestamptz, ${old90}::timestamptz + interval '1 day', 1)`;
    // Dismissed report reporter nulled at 90d; open report untouched.
    const userId = `u-${randomUUID()}`;
    const penName = `ret${uniq()}`;
    await owner().sql`
      insert into "user" (id, name, email)
      values (${userId}, ${"Ret"}, ${`r-${randomUUID()}@example.test`})`;
    await owner().sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
         timezone, status, role, terms_version, age_attested_at)
      values (${userId}, ${penName}, ${penNameSkeleton(penName)},
        ${["en"]}, null, 'UTC', 'active', 'writer', 'v1',
        date_trunc('minute', now()))`;
    const threadId = randomUUID();
    const stitchId = randomUUID();
    await owner().sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id, rank_dirty)
      values (${threadId}, 'fragment', null, 'en', null, ${randomUUID()}, false)`;
    await owner().sql`
      insert into stitches
        (id, thread_id, hand_id, seq, signature, display_pen_name, hand_mark_id,
         text, word_count, grapheme_count, count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${randomUUID()}, 1, 'anonymous', null, null,
        'retention probe stitch text here', 6, 34, 'word',
        date_trunc('minute', now()), null)`;
    const dismissedId = randomUUID();
    const openId = randomUUID();
    await owner().sql`
      insert into reports (id, reporter_id, stitch_id, hand_mark_id, reason_code, note, status, created_at)
      values (${dismissedId}, ${userId}, ${stitchId}, null, 'unspecified', null, 'dismissed', ${old90}::timestamptz),
             (${openId}, ${userId}, ${stitchId}, null, 'unspecified', null, 'open', ${old90}::timestamptz)`;
    const stats = await runCleanupAuthJob(runtime().sql, now);
    expect(Number(stats.emailLogDeleted ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(stats.jobRunsDeleted ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(stats.rateWindowsDeleted ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(stats.reportsNulled ?? 0)).toBeGreaterThanOrEqual(1);
    const after = (await owner().sql`
      select id, reporter_id, status from reports
      where id in (${dismissedId}, ${openId})`) as unknown as {
      id: string; reporter_id: string | null; status: string;
    }[];
    expect(after.find((r) => r.id === dismissedId)?.reporter_id).toBeNull();
    expect(after.find((r) => r.id === openId)?.reporter_id).toBe(userId);
  });
});
