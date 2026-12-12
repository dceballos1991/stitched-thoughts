import { randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { computeCohorts } from "./cohorts";

// Plan 21 WP-G integration (local Postgres via the plan 01 harness):
// writer-local claim cohorts (A1/A2/A3, D1/D7/D30, real-writer share),
// timezone derivation inside SQL, answered-stitch semantics, <20
// suppression, and send-to-kept <=48h by template and shard joined on
// the consent HMAC. Fixtures are written as the owner; computeCohorts
// runs on the owner connection by design (see cohorts.ts header).
// Integration files share one database, so every id is unique to this
// suite and cleanup deletes only this suite's rows.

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

// Fixed run instant: every fixture window below has fully elapsed.
const NOW2 = new Date("2026-05-01T12:00:00.000Z");

const MY_USERS = new Set<string>();
const MY_THREADS = new Set<string>();
const MY_STITCHES = new Set<string>();

function uid(label: string): string {
  const id = `csg-${label}-${randomUUID()}`;
  MY_USERS.add(id);
  return id;
}

function skeleton(penName: string): string {
  return penName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");
}

async function reset(): Promise<void> {
  const sql = owner().sql;
  const users = [...MY_USERS];
  const threads = [...MY_THREADS];
  const stitches = [...MY_STITCHES];
  if (stitches.length > 0) {
    await sql`DELETE FROM restricted.author_links WHERE stitch_id = ANY(${stitches})`;
    await sql`DELETE FROM stitches WHERE id = ANY(${stitches})`;
  }
  if (threads.length > 0) {
    await sql`DELETE FROM restricted.hand_links WHERE thread_id = ANY(${threads})`;
    await sql`DELETE FROM threads WHERE id = ANY(${threads})`;
  }
  await sql`DELETE FROM email_log WHERE dedupe_key LIKE 'cohortsg-%'`;
  if (users.length > 0) {
    await sql`DELETE FROM email_consents WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM daily_spool WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM writer_profiles WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM "session" WHERE user_id = ANY(${users})`;
    await sql`DELETE FROM "user" WHERE id = ANY(${users})`;
  }
  MY_USERS.clear();
  MY_THREADS.clear();
  MY_STITCHES.clear();
}

type WriterSeed = { userId: string; penName: string };

async function seedWriter(opts: {
  timezone?: string;
  createdAt: string;
  deleted?: boolean;
}): Promise<WriterSeed> {
  const sql = owner().sql;
  const userId = uid("w");
  const penName = `pen${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  if (opts.deleted) {
    await sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
         timezone, status, role, terms_version, age_attested_at, created_at)
      values (${userId}, null, ${skeleton(penName)}, '{}', null,
        null, 'deleted', 'writer', null, null, ${opts.createdAt})`;
  } else {
    await sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
         timezone, status, role, terms_version, age_attested_at, created_at)
      values (${userId}, ${penName}, ${skeleton(penName)}, ${["en"]}, null,
        ${opts.timezone ?? "UTC"}, 'active', 'writer', 'v1',
        ${opts.createdAt}, ${opts.createdAt})`;
  }
  return { userId, penName };
}

async function seedKeptDay(userId: string, localDate: string): Promise<void> {
  await owner().sql`
    insert into daily_spool (user_id, local_date, unit, units_used)
    values (${userId}, ${localDate}::date, 'word', 5)
    on conflict do nothing`;
}

type StitchSpec = {
  author: WriterSeed;
  text: string;
  createdAt: string;
  hiddenAt?: string | null;
};

/** One thread: opener by specs[0].author, each later stitch continues the previous. */
async function seedThread(specs: StitchSpec[]): Promise<string[]> {
  const sql = owner().sql;
  const threadId = randomUUID();
  MY_THREADS.add(threadId);
  const handByUser = new Map<string, string>();
  const handFor = (userId: string): string => {
    const existing = handByUser.get(userId);
    if (existing) return existing;
    const hand = randomUUID();
    handByUser.set(userId, hand);
    return hand;
  };
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', null, 'en', null,
      ${handFor(specs[0]?.author.userId ?? "opener")})`;
  const stitchIds: string[] = [];
  for (const [index, spec] of specs.entries()) {
    const stitchId = randomUUID();
    MY_STITCHES.add(stitchId);
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${handFor(spec.author.userId)},
        ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1},
        'named', ${spec.author.penName}, null, ${spec.text},
        3, 12, 'word', ${spec.createdAt}, ${spec.hiddenAt ?? null})`;
    await sql`
      insert into restricted.author_links (stitch_id, writer_id)
      values (${stitchId}, ${spec.author.userId})`;
  }
  for (const [userId, handId] of handByUser) {
    await sql`
      insert into restricted.hand_links
        (thread_id, hand_id, writer_id, first_seq, color_idx)
      values (${threadId}, ${handId}, ${userId}, 1, 0)
      on conflict do nothing`;
  }
  return stitchIds;
}

async function seedConsent(opts: {
  userId: string;
  stream: string;
  emailHmac: string;
  locale: string;
  grantedAt: string;
  withdrawnAt?: string | null;
}): Promise<void> {
  await owner().sql`
    insert into email_consents
      (user_id, stream, email_hmac, source, copy_version, locale, "window",
       granted_at, withdrawn_at, withdrawn_source)
    values (${opts.userId}, ${opts.stream}, ${opts.emailHmac},
      'preference-centre', 'lifecycle-v1', ${opts.locale}, null,
      ${opts.grantedAt}, ${opts.withdrawnAt ?? null},
      ${opts.withdrawnAt ? "preference-centre" : null})`;
}

async function seedSend(opts: {
  templateKey: string;
  emailHmac: string;
  sentAt: string;
  status?: string;
}): Promise<void> {
  await owner().sql`
    insert into email_log
      (template_key, dedupe_key, email_hmac, status, sent_at, created_at)
    values (${opts.templateKey}, ${`cohortsg-${randomUUID()}`},
      ${opts.emailHmac}, ${opts.status ?? "sent"},
      ${opts.sentAt}, ${opts.sentAt})`;
}

function hmac(label: string): string {
  return `csg-hmac-${label}-${randomUUID()}`;
}

// Claim date 2026-03-03 (UTC writers, created 10:00Z). Patterns:
// w0-w9 kept +1 (03-04); w10-w14 kept +7 (03-10); w15-w19 kept +30
// (04-02); w0-w2 also kept +12 (03-15); everyone kept claim day.
// Answered: w0, w1, w3 (visible continuations); w2's answer is hidden.
async function seedCohortA(): Promise<WriterSeed[]> {
  const writers: WriterSeed[] = [];
  for (let i = 0; i < 20; i += 1) {
    writers.push(
      await seedWriter({ createdAt: "2026-03-03T10:00:00.000Z" }),
    );
  }
  for (const [i, w] of writers.entries()) {
    await seedKeptDay(w.userId, "2026-03-03");
    if (i < 10) await seedKeptDay(w.userId, "2026-03-04");
    if (i >= 10 && i < 15) await seedKeptDay(w.userId, "2026-03-10");
    if (i >= 15) await seedKeptDay(w.userId, "2026-04-02");
    if (i < 3) await seedKeptDay(w.userId, "2026-03-15");
  }
  const other = writers[10];
  for (const i of [0, 1, 3]) {
    await seedThread([
      {
        author: writers[i],
        text: "an opening stitch here",
        createdAt: "2026-03-05T10:00:00.000Z",
      },
      {
        author: other,
        text: "a continuation from another hand",
        createdAt: "2026-03-06T10:00:00.000Z",
      },
    ]);
  }
  await seedThread([
    {
      author: writers[2],
      text: "another opening stitch here",
      createdAt: "2026-03-05T11:00:00.000Z",
    },
    {
      author: other,
      text: "a continuation later hidden",
      createdAt: "2026-03-06T11:00:00.000Z",
      hiddenAt: "2026-03-07T11:00:00.000Z",
    },
  ]);
  return writers;
}

describeDb("lifecycle cohorts (WP-G)", () => {
  beforeEach(async () => {
    await reset();
  });
  afterAll(async () => {
    await reset();
    await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
    ownerClient = null;
  });

  it("computes A1/A3/D1/D7/D30 and real-writer share per claim cohort", async () => {
    await seedCohortA();
    // A deleted tombstone claiming the same day must not join the cohort.
    await seedWriter({ createdAt: "2026-03-03T10:00:00.000Z", deleted: true });

    const report = await computeCohorts(owner().sql, { now: NOW2 });
    expect(report.generatedAt).toBe("2026-05-01T12:00:00.000Z");
    const row = report.cohorts.find((c) => c.claimDate === "2026-03-03");
    expect(row).toBeDefined();
    expect(row?.suppressed).toBe(false);
    expect(row?.cohortSize).toBe(20);
    expect(row?.a1).toEqual({ numerator: 20, denominator: 20, rate: 1 });
    // Answered: w0, w1, w3 visible; w2 hidden answer does not count.
    expect(row?.a2).toEqual({ numerator: 3, denominator: 20, rate: 0.15 });
    // A3: kept later within 7d = w0-w9 (+1) and w10-w14 (+7).
    expect(row?.a3).toEqual({ numerator: 15, denominator: 20, rate: 0.75 });
    expect(row?.d1).toEqual({ numerator: 10, denominator: 20, rate: 0.5 });
    expect(row?.d7).toEqual({ numerator: 5, denominator: 20, rate: 0.25 });
    expect(row?.d30).toEqual({ numerator: 5, denominator: 20, rate: 0.25 });
    // Real writers: w0, w1 only (3 kept days in first 30 + answered);
    // w2 has 3 kept days but no visible answer; w3 answered with 2 days.
    expect(row?.realWriter).toEqual({
      numerator: 2,
      denominator: 20,
      rate: 0.1,
    });
  });

  it("derives the claim date in the claimed timezone inside SQL", async () => {
    // 2026-03-03T11:00Z is 2026-03-04T01:00 in Pacific/Kiritimati (UTC+14):
    // a UTC-naive derivation would cohort these writers under 2026-03-03.
    for (let i = 0; i < 20; i += 1) {
      await seedWriter({
        timezone: "Pacific/Kiritimati",
        createdAt: "2026-03-03T11:00:00.000Z",
      });
    }
    const report = await computeCohorts(owner().sql, { now: NOW2 });
    const row = report.cohorts.find((c) => c.claimDate === "2026-03-04");
    expect(row?.cohortSize).toBe(20);
    expect(row?.a1).toEqual({ numerator: 0, denominator: 20, rate: 0 });
    expect(
      report.cohorts.some(
        (c) => c.claimDate === "2026-03-03" && c.cohortSize === 20,
      ),
    ).toBe(false);
  });

  it("suppresses cohorts under 20 writers whole", async () => {
    for (let i = 0; i < 3; i += 1) {
      const w = await seedWriter({ createdAt: "2026-03-09T10:00:00.000Z" });
      await seedKeptDay(w.userId, "2026-03-09");
    }
    const report = await computeCohorts(owner().sql, { now: NOW2 });
    const row = report.cohorts.find((c) => c.claimDate === "2026-03-09");
    expect(row?.suppressed).toBe(true);
    expect(row?.cohortSize).toBeNull();
    expect(row?.a1.rate).toBeNull();
    expect(row?.realWriter.denominator).toBeNull();
  });

  it("measures send-to-kept within 48h by template and shard", async () => {
    // 20 en writers (claim 2026-03-10), line consent open from 2026-04-01.
    const senders: { writer: WriterSeed; hmac: string }[] = [];
    for (let i = 0; i < 20; i += 1) {
      const writer = await seedWriter({
        createdAt: "2026-03-10T10:00:00.000Z",
      });
      const h = hmac(`en${i}`);
      await seedConsent({
        userId: writer.userId,
        stream: "line",
        emailHmac: h,
        locale: "en",
        grantedAt: "2026-04-01T00:00:00.000Z",
      });
      senders.push({ writer, hmac: h });
      await seedSend({
        templateKey: "line-letter",
        emailHmac: h,
        sentAt: "2026-04-20T08:00:00.000Z",
      });
    }
    // Transactional sends never enter the lifecycle cells.
    await seedSend({
      templateKey: "magic-link",
      emailHmac: senders[0].hmac,
      sentAt: "2026-04-20T08:00:00.000Z",
    });
    // Kept within 48h: sender0 at +24h, sender1 at exactly +48h.
    // Sender2 at +49h and sender3 hidden at +24h do not count.
    await seedThread([
      {
        author: senders[0].writer,
        text: "kept a day after the letter",
        createdAt: "2026-04-21T08:00:00.000Z",
      },
    ]);
    await seedThread([
      {
        author: senders[1].writer,
        text: "kept two days after the letter",
        createdAt: "2026-04-22T08:00:00.000Z",
      },
    ]);
    await seedThread([
      {
        author: senders[2].writer,
        text: "kept just too late for the window",
        createdAt: "2026-04-22T09:00:00.000Z",
      },
    ]);
    await seedThread([
      {
        author: senders[3].writer,
        text: "kept then hidden inside the window",
        createdAt: "2026-04-21T08:00:00.000Z",
        hiddenAt: "2026-04-21T09:00:00.000Z",
      },
    ]);

    // A 3-send es cell stays suppressed whole.
    for (let i = 0; i < 3; i += 1) {
      const writer = await seedWriter({
        createdAt: "2026-03-11T10:00:00.000Z",
      });
      const h = hmac(`es${i}`);
      await seedConsent({
        userId: writer.userId,
        stream: "line",
        emailHmac: h,
        locale: "es",
        grantedAt: "2026-04-01T00:00:00.000Z",
      });
      await seedSend({
        templateKey: "line-letter-es",
        emailHmac: h,
        sentAt: "2026-04-20T08:00:00.000Z",
      });
    }

    // Consent withdrawn before send: the send resolves to no recipient
    // and produces no cell at all.
    for (let i = 0; i < 20; i += 1) {
      const writer = await seedWriter({
        createdAt: "2026-03-12T10:00:00.000Z",
      });
      const h = hmac(`wd${i}`);
      await seedConsent({
        userId: writer.userId,
        stream: "digest",
        emailHmac: h,
        locale: "en",
        grantedAt: "2026-04-01T00:00:00.000Z",
        withdrawnAt: "2026-04-15T00:00:00.000Z",
      });
      await seedSend({
        templateKey: "return-touch",
        emailHmac: h,
        sentAt: "2026-04-20T08:00:00.000Z",
      });
    }

    const report = await computeCohorts(owner().sql, { now: NOW2 });
    const en = report.sendKept.find(
      (r) => r.templateKey === "line-letter" && r.shard === "en",
    );
    expect(en).toEqual({
      templateKey: "line-letter",
      shard: "en",
      suppressed: false,
      sends: 20,
      keptWithin48h: 2,
      rate: 0.1,
    });
    const es = report.sendKept.find(
      (r) => r.templateKey === "line-letter-es" && r.shard === "es",
    );
    expect(es?.suppressed).toBe(true);
    expect(es?.sends).toBeNull();
    expect(es?.rate).toBeNull();
    expect(
      report.sendKept.some((r) => r.templateKey === "return-touch"),
    ).toBe(false);
    expect(
      report.sendKept.some((r) => r.templateKey === "magic-link"),
    ).toBe(false);
  });

  it("refuses the app_runtime connection instead of reading empty cohorts", async () => {
    const runtime = postgres(runtimeUrl(), { max: 1, prepare: false }) as Sql;
    try {
      await expect(computeCohorts(runtime, { now: NOW2 })).rejects.toThrow(
        /owner\/migration connection/,
      );
    } finally {
      await runtime.end({ timeout: 2 }).catch(() => undefined);
    }
  });
});
