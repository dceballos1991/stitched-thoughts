import { createHash, randomBytes, randomUUID } from "node:crypto";
import postgres, { type TransactionSql } from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "./client";

// Plan 02b invariants suite (docs/backend/02b-schema-restricted.md):
// restricted schema, definer identity, grant denials, spool debit shape,
// triggers, colour parity, and the deletion tombstone shape -- all
// behavioural, against local Postgres via the plan 01 harness.
const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_MIGRATION_URL is required");
  return url;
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

type Tx = TransactionSql;

function tokenToHash(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function minuteNow(): Date {
  return new Date(Math.floor(Date.now() / 60_000) * 60_000);
}

async function withGuc<T>(
  client: StitchedDbClient,
  sessionTokenHash: string,
  run: (tx: Tx) => Promise<T>,
): Promise<T> {
  return client.sql.begin(async (tx) => {
    await tx`select set_config('app.session_token_hash', ${sessionTokenHash}, true)`;
    return run(tx);
  }) as unknown as Promise<T>;
}

async function withModeratorGuc<T>(
  sessionTokenHash: string,
  run: (tx: Tx) => Promise<T>,
): Promise<T> {
  return owner().sql.begin(async (tx) => {
    await tx.unsafe("set local role app_moderator");
    await tx`select set_config('app.session_token_hash', ${sessionTokenHash}, true)`;
    return run(tx);
  }) as unknown as Promise<T>;
}

async function expectSqlError(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

type SeededWriter = {
  userId: string;
  email: string;
  penName: string;
  skeleton: string;
  sessionHash: string;
};

async function seedUser(
  sql: StitchedDbClient["sql"],
  opts: { userId?: string; name?: string } = {},
): Promise<{ userId: string; email: string }> {
  const userId = opts.userId ?? `u-${randomUUID()}`;
  const email = `w-${randomUUID()}@example.test`;
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${opts.name ?? "Writer"}, ${email})`;
  return { userId, email };
}

async function seedSession(
  sql: StitchedDbClient["sql"],
  userId: string,
  opts: { ageMinutes?: number } = {},
): Promise<string> {
  const raw = randomUUID();
  const hash = tokenToHash(raw);
  const age = opts.ageMinutes ?? 0;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${hash},
      now() + interval '30 days',
      date_trunc('minute', now() - (${age}::int * interval '1 minute')))`;
  return hash;
}

async function seedProfile(
  sql: StitchedDbClient["sql"],
  userId: string,
  opts: {
    penName?: string;
    skeleton?: string;
    role?: string;
    status?: string;
    timezone?: string;
    tzChangedAt?: string | null;
    legalHoldAt?: boolean;
    readLanguages?: string[];
    threadsStitched?: number;
    keptCount?: number;
    lastSignature?: string | null;
  } = {},
): Promise<{ penName: string; skeleton: string }> {
  const penName = opts.penName ?? `pen-${randomUUID().slice(0, 8)}`;
  const skeleton = opts.skeleton ?? penName.replace(/[^a-z0-9]/gi, "").toLowerCase();
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at, legal_hold_at,
       threads_stitched, kept_count, tz_changed_at)
    values (
      ${userId}, ${penName}, ${skeleton},
      ${opts.readLanguages ?? ["en"]},
      ${opts.lastSignature ?? null},
      ${opts.timezone ?? "UTC"},
      ${opts.status ?? "active"},
      ${opts.role ?? "writer"},
      'v1', date_trunc('minute', now()),
      ${opts.legalHoldAt ? minuteNow().toISOString() : null},
      ${opts.threadsStitched ?? 0}, ${opts.keptCount ?? 0},
      ${opts.tzChangedAt ?? null})`;
  return { penName, skeleton };
}

async function seedWriter(
  sql: StitchedDbClient["sql"],
  opts: {
    penName?: string;
    role?: string;
    timezone?: string;
    ageMinutes?: number;
    userId?: string;
    name?: string;
    profile?: Parameters<typeof seedProfile>[2];
  } = {},
): Promise<SeededWriter> {
  const { userId, email } = await seedUser(sql, {
    userId: opts.userId,
    name: opts.name,
  });
  const { penName, skeleton } = await seedProfile(sql, userId, {
    penName: opts.penName,
    role: opts.role,
    timezone: opts.timezone,
    ...opts.profile,
  });
  const sessionHash = await seedSession(sql, userId, {
    ageMinutes: opts.ageMinutes,
  });
  return { userId, email, penName, skeleton, sessionHash };
}

async function seedThread(
  sql: StitchedDbClient["sql"],
  opts: { stitchCount?: number; knotted?: boolean; hidden?: boolean } = {},
): Promise<string> {
  const rows = await sql<{ id: string }[]>`
    insert into threads (form, title, lang, seed_word, opener_hand_id, stitch_count, knotted_at, hidden_at)
    values ('story', 'a thread', 'en', 'seed', ${randomUUID()},
      ${opts.stitchCount ?? 0},
      ${opts.knotted ? minuteNow().toISOString() : null},
      ${opts.hidden ? minuteNow().toISOString() : null})
    returning id`;
  return rows[0]?.id ?? "";
}

async function seedStitch(
  sql: StitchedDbClient["sql"],
  threadId: string,
  handId: string,
  seq: number,
  opts: {
    signature?: "named" | "anonymous";
    penName?: string | null;
    handMarkId?: string | null;
    text?: string;
  } = {},
): Promise<string> {
  const signature = opts.signature ?? "named";
  const rows = await sql<{ id: string }[]>`
    insert into stitches
      (thread_id, hand_id, parent_stitch_id, seq, signature,
       display_pen_name, hand_mark_id, text, word_count, grapheme_count,
       count_unit)
    values (${threadId}, ${handId},
      (select id from stitches where thread_id = ${threadId} and seq = ${seq - 1}),
      ${seq}, ${signature},
      ${signature === "named" ? (opts.penName ?? "SomePen") : null},
      ${opts.handMarkId ?? null},
      ${opts.text ?? "hello world"}, 2, 11, 'word')
    returning id`;
  return rows[0]?.id ?? "";
}

async function linkAuthor(
  sql: StitchedDbClient["sql"],
  stitchId: string,
  writerId: string,
  mutationId: string | null = null,
): Promise<void> {
  await sql`
    insert into restricted.author_links (stitch_id, writer_id, client_mutation_id)
    values (${stitchId}, ${writerId}, ${mutationId})`;
}

async function linkHand(
  sql: StitchedDbClient["sql"],
  threadId: string,
  handId: string,
  writerId: string,
  firstSeq: number,
  colorIdx: number,
): Promise<void> {
  await sql`
    insert into restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
    values (${threadId}, ${handId}, ${writerId}, ${firstSeq}, ${colorIdx})`;
}

describeDb("02b schema invariants", () => {
  afterAll(async () => {
    await runtimeClient?.sql.end();
    await ownerClient?.sql.end();
    runtimeClient = null;
    ownerClient = null;
  });

  it("rejects named-with-null-pen and anonymous-with-mark (D-05/S6)", async () => {
    const sql = owner().sql;
    const threadId = await seedThread(sql);
    await expectSqlError(
      sql`
        insert into stitches
          (thread_id, hand_id, seq, signature, display_pen_name, text, word_count, grapheme_count, count_unit)
        values (${threadId}, ${randomUUID()}, 1, 'named', null, 'hello world', 2, 11, 'word')`,
      "23514",
    );
    const writer = await seedWriter(sql);
    const marks = await sql<{ id: string }[]>`
      insert into hand_marks (user_id, version, width, height, strokes)
      values (${writer.userId}, 1, 10, 10, null) returning id`;
    await expectSqlError(
      sql`
        insert into stitches
          (thread_id, hand_id, seq, signature, display_pen_name, hand_mark_id, text, word_count, grapheme_count, count_unit)
        values (${threadId}, ${randomUUID()}, 1, 'anonymous', null, ${marks[0]?.id}, 'hello world', 2, 11, 'word')`,
      "23514",
    );
  });

  it("rejects a confusable skeleton pair (penNameSkeleton fixtures)", async () => {
    const sql = owner().sql;
    const plain = penNameSkeleton("Marrow");
    const confusable = penNameSkeleton("m\u0430rrow");
    expect(confusable).toBe(plain);
    const first = await seedUser(sql);
    await seedProfile(sql, first.userId, { penName: "Marrow", skeleton: plain });
    const second = await seedUser(sql);
    await expectSqlError(
      seedProfile(sql, second.userId, {
        penName: "m\u0430rrow",
        skeleton: confusable,
      }),
      "23505",
    );
  });

  it("rejects a sub-minute created_at (R8/S7)", async () => {
    const sql = owner().sql;
    await expectSqlError(
      sql`
        insert into threads (form, title, lang, opener_hand_id, created_at)
        values ('story', 'timed', 'en', ${randomUUID()}, '2026-01-01 00:00:30+00'::timestamptz)`,
      "23514",
    );
  });

  it("denies app_runtime any read of restricted tables", async () => {
    await expectSqlError(
      runtime().sql`select stitch_id from restricted.author_links limit 1`,
      "42501",
    );
    await expectSqlError(
      runtime().sql`select hand_id from restricted.hand_links limit 1`,
      "42501",
    );
    await expectSqlError(
      runtime().sql`select hmac_pair from restricted.reveal_audit limit 1`,
      "42501",
    );
  });

  it("raises 42501 for every writer-bound definer with an unset GUC (S1)", async () => {
    const threadId = randomUUID();
    const stitchId = randomUUID();
    const calls: ReadonlyArray<(tx: Tx) => Promise<unknown>> = [
      (tx) => tx`select restricted.get_or_create_hand(${threadId})`,
      (tx) => tx`select restricted.insert_author_link(${stitchId}, 'mut')`,
      (tx) => tx`select * from restricted.find_stitch_by_mutation('mut')`,
      (tx) =>
        tx`select restricted.fanout_stitch_notifications(${threadId}, 'stitched', ${stitchId}, ${randomUUID()}, 0)`,
      (tx) => tx`select restricted.my_anonymous_stitches()`,
      (tx) => tx`select restricted.my_active_threads()`,
      (tx) => tx`select restricted.my_hand(${threadId})`,
      (tx) => tx`select * from restricted.my_spool()`,
      (tx) => tx`select restricted.my_timezone()`,
      (tx) =>
        tx`select restricted.create_writer_profile('Nope', 'nope-x', 'UTC', ${["en"]}, 'v1')`,
      (tx) => tx`select restricted.my_email()`,
      (tx) => tx`select restricted.tombstone_self()`,
    ];
    for (const call of calls) {
      await expectSqlError(
        runtime().sql.begin(async (tx) => call(tx)),
        "42501",
      );
    }
  });

  it("shows writer B only B rows through the definers (S1)", async () => {
    const sql = owner().sql;
    const a = await seedWriter(sql, { timezone: "Europe/Paris" });
    const b = await seedWriter(sql, { timezone: "Asia/Tokyo" });
    const threadA = await seedThread(sql);
    const threadB = await seedThread(sql);
    const handA = randomUUID();
    const handB = randomUUID();
    const stitchA = await seedStitch(sql, threadA, handA, 1, {
      signature: "anonymous",
    });
    const stitchB = await seedStitch(sql, threadB, handB, 1, {
      signature: "anonymous",
    });
    await linkAuthor(sql, stitchA, a.userId);
    await linkAuthor(sql, stitchB, b.userId);
    await linkHand(sql, threadA, handA, a.userId, 1, 0);
    await linkHand(sql, threadB, handB, b.userId, 1, 0);
    await sql`
      insert into daily_spool (user_id, local_date, unit, units_used)
      values (${a.userId}, '2026-01-01', 'word', 10), (${b.userId}, '2026-01-02', 'word', 20)`;

    await withGuc(runtime(), b.sessionHash, async (tx) => {
      const anon = await tx<{ stitch_id: string }[]>`
        select restricted.my_anonymous_stitches() as stitch_id`;
      expect(anon.map((r) => r.stitch_id)).toEqual([stitchB]);
      const spool = await tx<
        { local_date: string; unit: string; units_used: number }[]
      >`select * from restricted.my_spool()`;
      expect(
        spool.map((r) => ({
          local_date: String(r.local_date).slice(0, 10),
          unit: r.unit,
          units_used: r.units_used,
        })),
      ).toEqual([{ local_date: "2026-01-02", unit: "word", units_used: 20 }]);
      const active = await tx<{ thread_id: string }[]>`
        select restricted.my_active_threads() as thread_id`;
      expect(active.map((r) => r.thread_id)).toEqual([threadB]);
      const hand = await tx<{ hand_id: string | null }[]>`
        select restricted.my_hand(${threadB}) as hand_id`;
      expect(hand[0]?.hand_id).toBe(handB);
      const noHand = await tx<{ hand_id: string | null }[]>`
        select restricted.my_hand(${threadA}) as hand_id`;
      expect(noHand[0]?.hand_id).toBeNull();
    });

    const staleB = await seedSession(sql, b.userId, { ageMinutes: 11 });
    await withGuc(runtime(), staleB, async (tx) => {
      const anon = await tx<{ stitch_id: string }[]>`
        select restricted.my_anonymous_stitches() as stitch_id`;
      expect(anon).toEqual([]);
    });
  });

  it("never leaks a GUC across pooled-connection reuse (E21)", async () => {
    const sql = owner().sql;
    const a = await seedWriter(sql, { timezone: "Europe/Paris" });
    const b = await seedWriter(sql, { timezone: "Asia/Tokyo" });
    const pooled = postgres(runtimeUrl(), { max: 1, prepare: false });
    try {
      const tzA = await pooled.begin(async (tx) => {
        await tx`select set_config('app.session_token_hash', ${a.sessionHash}, true)`;
        const rows = await tx<{ tz: string | null }[]>`
          select restricted.my_timezone() as tz`;
        return rows[0]?.tz;
      });
      expect(tzA).toBe("Europe/Paris");
      await expectSqlError(
        pooled.begin(async (tx) => {
          const rows = await tx<{ tz: string | null }[]>`
            select restricted.my_timezone() as tz`;
          return rows[0]?.tz;
        }),
        "42501",
      );
      const tzB = await pooled.begin(async (tx) => {
        await tx`select set_config('app.session_token_hash', ${b.sessionHash}, true)`;
        const rows = await tx<{ tz: string | null }[]>`
          select restricted.my_timezone() as tz`;
        return rows[0]?.tz;
      });
      expect(tzB).toBe("Asia/Tokyo");
    } finally {
      await pooled.end();
    }
  });

  it("create_writer_profile inserts only the caller's row (S2/R6)", async () => {
    const sql = owner().sql;
    const { userId } = await seedUser(sql);
    const sessionHash = await seedSession(sql, userId);
    const penName = `Claimed${randomUUID().slice(0, 6)}`;
    const skeleton = penName.toLowerCase();
    const call = (tx: Tx) =>
      tx`select restricted.create_writer_profile(${penName}, ${skeleton}, 'Europe/Paris', ${["en", "fr"]}, 'v1')`;
    await withGuc(runtime(), sessionHash, call);
    const rows = await sql<
      {
        pen_name: string; role: string; status: string;
        tz_changed_at: Date | null; age_attested_at: Date | null;
        timezone: string;
      }[]
    >`
      select pen_name, role, status, tz_changed_at, age_attested_at, timezone
      from writer_profiles where user_id = ${userId}`;
    expect(rows[0]?.pen_name).toBe(penName);
    expect(rows[0]?.role).toBe("writer");
    expect(rows[0]?.status).toBe("active");
    expect(rows[0]?.timezone).toBe("Europe/Paris");
    expect(rows[0]?.tz_changed_at).toBeNull();
    const attested = rows[0]?.age_attested_at
      ? new Date(String(rows[0].age_attested_at))
      : null;
    expect(attested).not.toBeNull();
    expect(attested?.getUTCSeconds()).toBe(0);
    expect(attested?.getUTCMilliseconds()).toBe(0);
    await expectSqlError(withGuc(runtime(), sessionHash, call), "23505");
  });

  it("user_by_email needs no GUC; my_email is own-only recent-auth (S1)", async () => {
    const sql = owner().sql;
    const w = await seedWriter(sql);
    const found = await runtime().sql<{ id: string; email: string }[]>`
      select * from restricted.user_by_email(${w.email})`;
    expect(found).toHaveLength(1);
    expect(found[0]?.id).toBe(w.userId);
    expect(found[0]?.email).toBe(w.email);
    const missing = await runtime().sql`
      select * from restricted.user_by_email(${"nobody-" + randomUUID() + "@example.test"})`;
    expect(missing).toHaveLength(0);

    await withGuc(runtime(), w.sessionHash, async (tx) => {
      const rows = await tx<{ email: string | null }[]>`
        select restricted.my_email() as email`;
      expect(rows[0]?.email).toBe(w.email);
    });
    const stale = await seedSession(sql, w.userId, { ageMinutes: 11 });
    await expectSqlError(
      withGuc(runtime(), stale, async (tx) => {
        await tx`select restricted.my_email()`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(w.sessionHash, async (tx) => {
        await tx`select * from restricted.user_by_email(${w.email})`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(w.sessionHash, async (tx) => {
        await tx`select restricted.my_email()`;
      }),
      "42501",
    );
  });

  it("denies every privilege-escape write as app_runtime (S2/E20)", async () => {
    const sql = owner().sql;
    const w = await seedWriter(sql);
    const threadId = await seedThread(sql);
    const rt = runtime().sql;
    await expectSqlError(
      rt`update writer_profiles set role = 'owner' where user_id = ${w.userId}`,
      "42501",
    );
    await expectSqlError(
      rt`update writer_profiles set status = 'banned' where user_id = ${w.userId}`,
      "42501",
    );
    await expectSqlError(
      rt`update writer_profiles set legal_hold_at = date_trunc('minute', now()) where user_id = ${w.userId}`,
      "42501",
    );
    await expectSqlError(
      rt`update threads set hidden_at = date_trunc('minute', now()) where id = ${threadId}`,
      "42501",
    );
    await expectSqlError(rt`select email from "user" where id = ${w.userId}`, "42501");
    await expectSqlError(
      rt`update "user" set email = 'taken@example.test' where id = ${w.userId}`,
      "42501",
    );
    await expectSqlError(
      rt`select timezone from writer_profiles where user_id = ${w.userId}`,
      "42501",
    );
    await expectSqlError(rt`select id from audit_log limit 1`, "42501");
    await expectSqlError(
      rt`insert into writer_profiles (user_id, pen_name_skeleton) values (${randomUUID()}, 'direct-insert-x')`,
      "42501",
    );
    await expectSqlError(
      rt`update reports set status = 'dismissed' where id = ${randomUUID()}`,
      "42501",
    );
    // Granted positives: own-column reads and the audit INSERT (sequence).
    const own = await rt<{ pen_name: string | null }[]>`
      select pen_name from writer_profiles where user_id = ${w.userId}`;
    expect(own[0]?.pen_name).toBe(w.penName);
    await rt`
      insert into audit_log (actor_type, action, entity_type, data)
      values ('system', 'probe', 'probe', '{}'::jsonb)`;
  });

  it("allows hidden_at only as app_moderator (S2)", async () => {
    const sql = owner().sql;
    const w = await seedWriter(sql, { role: "steward" });
    const threadId = await seedThread(sql);
    const handId = randomUUID();
    const stitchId = await seedStitch(sql, threadId, handId, 1);
    await withModeratorGuc(w.sessionHash, async (tx) => {
      await tx`update threads set hidden_at = date_trunc('minute', now()) where id = ${threadId}`;
      await tx`update stitches set hidden_at = date_trunc('minute', now()) where id = ${stitchId}`;
    });
    const rows = await sql<{ hidden_at: Date | null }[]>`
      select hidden_at from threads where id = ${threadId}`;
    expect(rows[0]?.hidden_at).not.toBeNull();
  });

  it("debits word and char pools independently by writer-local date (D-39)", async () => {
    const sql = owner().sql;
    const kiritimati = await seedWriter(sql, { timezone: "Pacific/Kiritimati" });
    const hawaii = await seedWriter(sql, { timezone: "US/Hawaii" });
    const upsert = (
      tx: Tx,
      userId: string,
      unit: string,
      units: number,
      limit: number,
    ) => tx`
      insert into daily_spool (user_id, local_date, unit, units_used)
      select ${userId}, (now() at time zone (select restricted.my_timezone()))::date, ${unit}, ${units}
      on conflict (user_id, local_date, unit)
      do update set units_used = daily_spool.units_used + excluded.units_used
      where daily_spool.units_used + excluded.units_used <= ${limit}
      returning units_used`;

    const dates = await withGuc(runtime(), kiritimati.sessionHash, async (tx) => {
      const tzRows = await tx<{ tz: string | null }[]>`
        select restricted.my_timezone() as tz`;
      expect(tzRows[0]?.tz).toBe("Pacific/Kiritimati");
      const first = await upsert(tx, kiritimati.userId, "word", 40, 100);
      expect(first[0]?.units_used).toBe(40);
      const second = await upsert(tx, kiritimati.userId, "word", 20, 100);
      expect(second[0]?.units_used).toBe(60);
      const charPool = await upsert(tx, kiritimati.userId, "char", 100, 300);
      expect(charPool[0]?.units_used).toBe(100);
      const over = await upsert(tx, kiritimati.userId, "word", 50, 100);
      expect(over).toHaveLength(0);
      const dateRows = await tx<{ d: string }[]>`
        select ((now() at time zone (select restricted.my_timezone()))::date)::text as d`;
      const spool = await tx<{ unit: string; units_used: number }[]>`
        select * from restricted.my_spool()`;
      expect(spool.find((r) => r.unit === "word")?.units_used).toBe(60);
      return dateRows[0]?.d;
    });

    const hawaiiDate = await withGuc(runtime(), hawaii.sessionHash, async (tx) => {
      const rows = await tx<{ d: string }[]>`
        select ((now() at time zone (select restricted.my_timezone()))::date)::text as d`;
      const wrote = await upsert(tx, hawaii.userId, "word", 10, 100);
      expect(wrote[0]?.units_used).toBe(10);
      return rows[0]?.d;
    });
    expect(hawaiiDate).not.toBe(dates);
  });

  it("scopes direct spool reads to the session writer (RLS, S24 intent)", async () => {
    const sql = owner().sql;
    const a = await seedWriter(sql);
    const b = await seedWriter(sql);
    await sql`
      insert into daily_spool (user_id, local_date, unit, units_used)
      values (${a.userId}, '2026-02-01', 'word', 11), (${b.userId}, '2026-02-01', 'word', 22)`;
    await withGuc(runtime(), b.sessionHash, async (tx) => {
      const rows = await tx<{ user_id: string; units_used: number }[]>`
        select user_id, units_used from daily_spool`;
      expect(rows).toEqual([{ user_id: b.userId, units_used: 22 }]);
    });
    await expectSqlError(
      withGuc(runtime(), b.sessionHash, async (tx) => {
        await tx`
          insert into daily_spool (user_id, local_date, unit, units_used)
          values (${a.userId}, '2026-02-02', 'word', 1)`;
      }),
      "42501",
    );
    const none = await runtime().sql`select user_id from daily_spool`;
    expect(none).toHaveLength(0);
  });

  it("resolves mutations for the caller only; replay returns false (E6)", async () => {
    const sql = owner().sql;
    const a = await seedWriter(sql);
    const b = await seedWriter(sql);
    const threadId = await seedThread(sql);
    const stitchA = await seedStitch(sql, threadId, randomUUID(), 1, {
      penName: a.penName,
    });
    const stitchB = await seedStitch(sql, threadId, randomUUID(), 2, {
      signature: "anonymous",
    });
    await withGuc(runtime(), a.sessionHash, async (tx) => {
      const inserted = await tx<{ ok: boolean }[]>`
        select restricted.insert_author_link(${stitchA}, 'mut-a') as ok`;
      expect(inserted[0]?.ok).toBe(true);
      const replay = await tx<{ ok: boolean }[]>`
        select restricted.insert_author_link(${stitchA}, 'mut-a') as ok`;
      expect(replay[0]?.ok).toBe(false);
      const clash = await tx<{ ok: boolean }[]>`
        select restricted.insert_author_link(${stitchB}, 'mut-a') as ok`;
      expect(clash[0]?.ok).toBe(false);
      const found = await tx<{ stitch_id: string; thread_id: string }[]>`
        select * from restricted.find_stitch_by_mutation('mut-a')`;
      expect(found).toEqual([{ stitch_id: stitchA, thread_id: threadId }]);
    });
    await withGuc(runtime(), b.sessionHash, async (tx) => {
      const found = await tx`select * from restricted.find_stitch_by_mutation('mut-a')`;
      expect(found).toHaveLength(0);
    });
  });

  it("fans out inside SQL with a derived pen name and count-only return (S1)", async () => {
    const sql = owner().sql;
    const actor = await seedWriter(sql, { penName: "FanActor" });
    const bee = await seedWriter(sql);
    const cee = await seedWriter(sql);
    const threadId = await seedThread(sql);
    const handActor = randomUUID();
    const handBee = randomUUID();
    const handCee = randomUUID();
    await linkHand(sql, threadId, handActor, actor.userId, 1, 0);
    await linkHand(sql, threadId, handBee, bee.userId, 2, 1);
    await linkHand(sql, threadId, handCee, cee.userId, 3, 2);
    const named = await seedStitch(sql, threadId, handActor, 1, {
      penName: "FanActor",
    });
    const anon = await seedStitch(sql, threadId, handBee, 2, {
      signature: "anonymous",
    });
    const latest = await seedStitch(sql, threadId, handCee, 3, {
      penName: "FanCee",
    });

    // Strands (plan 19): a stitched notice reaches only the writers
    // on the new stitch's path. The seq-3 stitch's path is all three
    // hands, so its fan-out (caller cee) reaches actor + bee.
    await withGuc(runtime(), cee.sessionHash, async (tx) => {
      const count = await tx<{ n: number }[]>`
        select restricted.fanout_stitch_notifications(${threadId}, 'stitched', ${latest}, ${handCee}, 0) as n`;
      expect(count[0]?.n).toBe(2);
      // Plan 05 stamps lead/label in the same transaction after fan-out.
      await tx`update notifications set stitch_lead = 'lead', thread_label = 'label' where stitch_id = ${latest}`;
      const replay = await tx<{ n: number }[]>`
        select restricted.fanout_stitch_notifications(${threadId}, 'stitched', ${latest}, ${handCee}, 0) as n`;
      expect(replay[0]?.n).toBe(0);
    });
    const namedRows = await sql<
      {
        recipient_id: string; actor_pen_name: string | null;
        stitch_lead: string | null; thread_label: string | null;
        color_seq: number | null; stitch_id: string | null;
      }[]
    >`
      select recipient_id, actor_pen_name, stitch_lead, thread_label, color_seq, stitch_id
      from notifications where thread_id = ${threadId} and kind = 'stitched' and stitch_id = ${latest}
      order by recipient_id`;
    expect(namedRows.map((r) => r.recipient_id).sort()).toEqual(
      [actor.userId, bee.userId].sort(),
    );
    expect(namedRows.every((r) => r.actor_pen_name === "FanCee")).toBe(true);
    expect(
      namedRows.every((r) => r.stitch_lead === "lead" && r.thread_label === "label"),
    ).toBe(true);
    expect(namedRows.every((r) => r.color_seq === 0 && r.stitch_id === latest)).toBe(true);
    await expectSqlError(
      withGuc(runtime(), cee.sessionHash, async (tx) => {
        await tx`select restricted.fanout_stitch_notifications(${threadId}, 'bogus', ${named}, ${handActor}, 0)`;
      }),
      "22023",
    );

    // The anonymous reply's path is actor + bee; caller actor
    // reaches bee alone, with a null derived pen name.
    await withGuc(runtime(), actor.sessionHash, async (tx) => {
      const count = await tx<{ n: number }[]>`
        select restricted.fanout_stitch_notifications(${threadId}, 'stitched', ${anon}, ${handBee}, 1) as n`;
      expect(count[0]?.n).toBe(1);
    });
    const anonRows = await sql<{ actor_pen_name: string | null }[]>`
      select actor_pen_name from notifications
      where thread_id = ${threadId} and kind = 'stitched' and stitch_id = ${anon}`;
    expect(anonRows).toHaveLength(1);
    expect(anonRows.every((r) => r.actor_pen_name === null)).toBe(true);

    await withGuc(runtime(), actor.sessionHash, async (tx) => {
      const count = await tx<{ n: number }[]>`
        select restricted.fanout_stitch_notifications(${threadId}, 'knotted', null, null, null) as n`;
      expect(count[0]?.n).toBe(2);
      const replay = await tx<{ n: number }[]>`
        select restricted.fanout_stitch_notifications(${threadId}, 'knotted', null, null, null) as n`;
      expect(replay[0]?.n).toBe(0);
    });
    const knottedRows = await sql<
      { actor_pen_name: string | null; stitch_id: string | null; color_seq: number | null }[]
    >`
      select actor_pen_name, stitch_id, color_seq from notifications
      where thread_id = ${threadId} and kind = 'knotted'`;
    expect(knottedRows).toHaveLength(2);
    expect(
      knottedRows.every(
        (r) => r.actor_pen_name === null && r.stitch_id === null && r.color_seq === null,
      ),
    ).toBe(true);
    await expectSqlError(
      withGuc(runtime(), actor.sessionHash, async (tx) => {
        await tx`select restricted.fanout_stitch_notifications(${threadId}, 'knotted', ${named}, null, null)`;
      }),
      "22023",
    );
    await expectSqlError(
      withGuc(runtime(), actor.sessionHash, async (tx) => {
        await tx`select restricted.fanout_stitch_notifications(${threadId}, 'stitched', ${named}, null, 0)`;
      }),
      "22023",
    );
    const otherThread = await seedThread(sql);
    await expectSqlError(
      withGuc(runtime(), actor.sessionHash, async (tx) => {
        await tx`select restricted.fanout_stitch_notifications(${otherThread}, 'stitched', ${named}, ${handActor}, 0)`;
      }),
      "22023",
    );
  });

  it("gates status and role definers by SQL role checks (S2/S13)", async () => {
    const sql = owner().sql;
    const steward = await seedWriter(sql, { role: "steward" });
    const ownerWriter = await seedWriter(sql, { role: "owner" });
    const plain = await seedWriter(sql);
    const targetStatus = await seedWriter(sql);
    const targetRole = await seedWriter(sql);

    await withModeratorGuc(steward.sessionHash, async (tx) => {
      await tx`select restricted.set_writer_status(${targetStatus.userId}, 'banned')`;
    });
    const banned = await sql<{ status: string }[]>`
      select status from writer_profiles where user_id = ${targetStatus.userId}`;
    expect(banned[0]?.status).toBe("banned");

    await expectSqlError(
      withModeratorGuc(plain.sessionHash, async (tx) => {
        await tx`select restricted.set_writer_status(${targetStatus.userId}, 'active')`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(steward.sessionHash, async (tx) => {
        await tx`select restricted.set_writer_role(${targetRole.userId}, 'steward')`;
      }),
      "42501",
    );
    await withModeratorGuc(ownerWriter.sessionHash, async (tx) => {
      await tx`select restricted.set_writer_role(${targetRole.userId}, 'steward')`;
    });
    const role = await sql<{ role: string }[]>`
      select role from writer_profiles where user_id = ${targetRole.userId}`;
    expect(role[0]?.role).toBe("steward");
    await expectSqlError(
      runtime().sql`select restricted.set_writer_status(${targetStatus.userId}, 'active')`,
      "42501",
    );
  });

  it("denies reveal except fresh owner sessions under the cap (D-08/R11)", async () => {
    const sql = owner().sql;
    await sql`
      insert into restricted.reveal_hmac_key (id, key)
      values (1, decode(${randomBytes(32).toString("hex")}, 'hex'))
      on conflict (id) do nothing`;
    const ownerWriter = await seedWriter(sql, { role: "owner" });
    const steward = await seedWriter(sql, { role: "steward" });
    const target = await seedWriter(sql);
    const threadId = await seedThread(sql);
    const stitchId = await seedStitch(sql, threadId, randomUUID(), 1, {
      penName: target.penName,
    });
    await linkAuthor(sql, stitchId, target.userId);
    const forged = tokenToHash(randomUUID());
    const staleOwner = await seedSession(sql, ownerWriter.userId, {
      ageMinutes: 11,
    });

    await expectSqlError(
      withGuc(runtime(), ownerWriter.sessionHash, async (tx) => {
        await tx`select restricted.moderator_reveal(${stitchId}, 'legal')`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(steward.sessionHash, async (tx) => {
        await tx`select restricted.moderator_reveal(${stitchId}, 'legal')`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(staleOwner, async (tx) => {
        await tx`select restricted.moderator_reveal(${stitchId}, 'legal')`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(forged, async (tx) => {
        await tx`select restricted.moderator_reveal(${stitchId}, 'legal')`;
      }),
      "42501",
    );
    await expectSqlError(
      withModeratorGuc(ownerWriter.sessionHash, async (tx) => {
        await tx`select restricted.moderator_reveal(${stitchId}, ${"x".repeat(501)})`;
      }),
      "22023",
    );

    // Cap relative to today's existing reveals (integrator): other
    // integration files share this database-global daily counter, so
    // an absolute cap of 1 flakes when a prior file revealed first.
    const capRows = (await sql`
      select daily_cap from restricted.reveal_limits where id = 1`) as unknown as {
      daily_cap: number;
    }[];
    const originalCap = capRows[0]?.daily_cap ?? 5;
    const countRows = (await sql`
      select count(*)::int as n from restricted.reveal_audit
      where created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`) as unknown as {
      n: number;
    }[];
    const revealedToday = countRows[0]?.n ?? 0;
    await sql`update restricted.reveal_limits set daily_cap = ${revealedToday + 1} where id = 1`;
    try {
      const revealed = await withModeratorGuc(
        ownerWriter.sessionHash,
        async (tx) => {
          const rows = await tx<{ revealed: string }[]>`
            select restricted.moderator_reveal(${stitchId}, 'court order ref') as revealed`;
          return rows[0]?.revealed;
        },
      );
      expect(revealed).toBe(target.userId);
      await expectSqlError(
        withModeratorGuc(ownerWriter.sessionHash, async (tx) => {
          await tx`select restricted.moderator_reveal(${stitchId}, 'second')`;
        }),
        "42501",
      );
    } finally {
      await sql`update restricted.reveal_limits set daily_cap = ${originalCap} where id = 1`;
    }

    const audit = await sql<
      { moderator_id: string; hmac_pair: string; reason: string }[]
    >`
      select moderator_id, hmac_pair, reason from restricted.reveal_audit
      where stitch_id = ${stitchId}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]?.moderator_id).toBe(ownerWriter.userId);
    expect(audit[0]?.hmac_pair).toMatch(/^[0-9a-f]{64}$/);
    expect(audit[0]?.reason).toBe("court order ref");
    const cols = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns
      where table_schema = 'restricted' and table_name = 'reveal_audit'`;
    expect(cols.map((c) => c.column_name)).not.toContain("writer_id");
  });

  it("notifies the hidden stitch author without exposing ids (D-31)", async () => {
    const sql = owner().sql;
    const steward = await seedWriter(sql, { role: "steward" });
    const plain = await seedWriter(sql);
    const target = await seedWriter(sql);
    const threadId = await seedThread(sql);
    const linked = await seedStitch(sql, threadId, randomUUID(), 1, {
      penName: target.penName,
    });
    await linkAuthor(sql, linked, target.userId);
    const unlinked = await seedStitch(sql, threadId, randomUUID(), 2, {
      signature: "anonymous",
    });

    const count = await withModeratorGuc(steward.sessionHash, async (tx) => {
      const rows = await tx<{ n: number }[]>`
        select restricted.notify_writer_of_hide(${linked}, 'a thread') as n`;
      return rows[0]?.n;
    });
    expect(count).toBe(1);
    const rows = await sql<
      {
        recipient_id: string; kind: string; actor_pen_name: string | null;
        stitch_lead: string | null; color_seq: number | null;
        thread_label: string | null; thread_id: string;
      }[]
    >`
      select recipient_id, kind, actor_pen_name, stitch_lead, color_seq, thread_label, thread_id
      from notifications where stitch_id = ${linked} and kind = 'moderation'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.recipient_id).toBe(target.userId);
    expect(rows[0]?.actor_pen_name).toBeNull();
    expect(rows[0]?.stitch_lead).toBeNull();
    expect(rows[0]?.color_seq).toBeNull();
    expect(rows[0]?.thread_label).toBe("a thread");
    expect(rows[0]?.thread_id).toBe(threadId);

    await expectSqlError(
      withModeratorGuc(plain.sessionHash, async (tx) => {
        await tx`select restricted.notify_writer_of_hide(${linked}, 'a thread')`;
      }),
      "42501",
    );
    await expectSqlError(
      withGuc(runtime(), steward.sessionHash, async (tx) => {
        await tx`select restricted.notify_writer_of_hide(${linked}, 'a thread')`;
      }),
      "42501",
    );
    const zero = await withModeratorGuc(steward.sessionHash, async (tx) => {
      const rows2 = await tx<{ n: number }[]>`
        select restricted.notify_writer_of_hide(${unlinked}, 'a thread') as n`;
      return rows2[0]?.n;
    });
    expect(zero).toBe(0);
    const after = await sql<{ n: number }[]>`
      select count(*)::int as n from notifications where stitch_id = ${unlinked}`;
    expect(after[0]?.n).toBe(0);
  });

  it("enforces stitch insert guards: twice-in-row, third, signature lock (E18)", async () => {
    const sql = owner().sql;
    const threadId = await seedThread(sql);
    const h1 = randomUUID();
    const h2 = randomUUID();
    await seedStitch(sql, threadId, h1, 1);
    await expectSqlError(seedStitch(sql, threadId, h1, 2), "22023");
    await seedStitch(sql, threadId, h2, 2);
    await expectSqlError(seedStitch(sql, threadId, h2, 3), "22023");
    await seedStitch(sql, threadId, h1, 3);
    await expectSqlError(seedStitch(sql, threadId, h1, 4), "22023");

    const mixed = await seedThread(sql);
    await seedStitch(sql, mixed, h1, 1);
    await seedStitch(sql, mixed, h2, 2, { signature: "anonymous" });
    await expectSqlError(
      seedStitch(sql, mixed, h1, 3, { signature: "anonymous" }),
      "22023",
    );

    const knotted = await seedThread(sql, { knotted: true });
    await expectSqlError(seedStitch(sql, knotted, h1, 1), "22023");
    const hidden = await seedThread(sql, { hidden: true });
    await expectSqlError(seedStitch(sql, hidden, h1, 1), "22023");

    const full = await seedThread(sql);
    const hands = [h1, h2, randomUUID(), randomUUID()];
    const order = [0, 1, 0, 1, 2, 3, 2, 3];
    for (let i = 0; i < order.length; i += 1) {
      await seedStitch(sql, full, hands[order[i] ?? 0] ?? h1, i + 1);
    }
    await expectSqlError(seedStitch(sql, full, h1, 8), "22023");
  });

  it("enforces stitch and thread immutability (E18/S6)", async () => {
    const sql = owner().sql;
    const writer = await seedWriter(sql);
    const marks = await sql<{ id: string }[]>`
      insert into hand_marks (user_id, version, width, height, strokes)
      values (${writer.userId}, 1, 10, 10, null) returning id`;
    const threadId = await seedThread(sql, { stitchCount: 1 });
    const stitchId = await seedStitch(sql, threadId, randomUUID(), 1, {
      penName: writer.penName,
      handMarkId: marks[0]?.id ?? null,
    });
    await expectSqlError(
      sql`update stitches set text = 'changed' where id = ${stitchId}`,
      "22023",
    );
    await expectSqlError(
      sql`update stitches set word_count = 3 where id = ${stitchId}`,
      "22023",
    );
    await expectSqlError(
      sql`update stitches set signature = 'anonymous' where id = ${stitchId}`,
      "22023",
    );
    await sql`
      update stitches
      set signature = 'anonymous', display_pen_name = null, hand_mark_id = null
      where id = ${stitchId}`;
    const flipped = await sql<{ signature: string }[]>`
      select signature from stitches where id = ${stitchId}`;
    expect(flipped[0]?.signature).toBe("anonymous");
    await expectSqlError(
      sql`update stitches set signature = 'named', display_pen_name = 'x' where id = ${stitchId}`,
      "22023",
    );

    await expectSqlError(
      sql`update threads set title = 'new title' where id = ${threadId}`,
      "22023",
    );
    await expectSqlError(
      sql`update threads set form = 'poem' where id = ${threadId}`,
      "22023",
    );
    await sql`update threads set stitch_count = 2 where id = ${threadId}`;

    await sql`insert into tags (name) values ('alpha') on conflict do nothing`;
    const tagThread = await seedThread(sql);
    await sql`
      insert into thread_tags (thread_id, tag_id, position)
      values (${tagThread}, 'alpha', 0)`;
    await sql`update threads set stitch_count = 1 where id = ${tagThread}`;
    await expectSqlError(
      sql`delete from thread_tags where thread_id = ${tagThread}`,
      "22023",
    );
  });

  it("enforces the monthly timezone guard with owner override (S24)", async () => {
    const sql = owner().sql;
    const ownerWriter = await seedWriter(sql, { role: "owner" });
    const recent = await seedWriter(sql, {
      timezone: "UTC",
      profile: { tzChangedAt: minuteNow().toISOString() },
    });
    const rt = runtime().sql;
    await expectSqlError(
      rt`
        update writer_profiles
        set timezone = 'Europe/Paris', tz_changed_at = date_trunc('minute', now())
        where user_id = ${recent.userId}`,
      "22023",
    );
    await withGuc(runtime(), ownerWriter.sessionHash, async (tx) => {
      await tx`
        update writer_profiles
        set timezone = 'Europe/Paris', tz_changed_at = date_trunc('minute', now())
        where user_id = ${recent.userId}`;
    });
    const moved = await sql<{ timezone: string }[]>`
      select timezone from writer_profiles where user_id = ${recent.userId}`;
    expect(moved[0]?.timezone).toBe("Europe/Paris");

    const old = await seedWriter(sql, {
      timezone: "UTC",
      profile: { tzChangedAt: "2020-01-01T00:00:00.000Z" },
    });
    await rt`
      update writer_profiles
      set timezone = 'Asia/Tokyo', tz_changed_at = date_trunc('minute', now())
      where user_id = ${old.userId}`;
  });

  it("keeps snapshots, reveal audit, and audit_log immutable (0003/0005)", async () => {
    const sql = owner().sql;
    const w = await seedWriter(sql);
    await sql`
      insert into public_stats_snapshots (user_id, as_of, threads_stitched, kept_count)
      values (${w.userId}, '2026-01-01', 1, 1)`;
    await expectSqlError(
      sql`update public_stats_snapshots set kept_count = 2 where user_id = ${w.userId}`,
      "42501",
    );
    await expectSqlError(
      sql`delete from public_stats_snapshots where user_id = ${w.userId}`,
      "42501",
    );
    const auditRows = await sql<{ id: string }[]>`
      insert into audit_log (actor_type, action, entity_type, data)
      values ('system', 'probe', 'probe', '{}'::jsonb) returning id`;
    const auditId = auditRows[0]?.id;
    await expectSqlError(
      sql`update audit_log set action = 'other' where id = ${auditId}`,
      "42501",
    );
    await expectSqlError(
      sql`delete from audit_log where id = ${auditId}`,
      "42501",
    );
    const threadId = await seedThread(sql);
    const stitchId = await seedStitch(sql, threadId, randomUUID(), 1);
    await sql`
      insert into restricted.reveal_audit (stitch_id, moderator_id, hmac_pair, reason)
      values (${stitchId}, ${w.userId}, ${"0".repeat(64)}, 'probe')`;
    await expectSqlError(
      sql`update restricted.reveal_audit set reason = 'other' where stitch_id = ${stitchId}`,
      "42501",
    );
  });

  it("keeps stored color_idx in parity with public derivation (S32)", async () => {
    const sql = owner().sql;
    const threadId = await seedThread(sql);
    const writers = [
      await seedWriter(sql),
      await seedWriter(sql),
      await seedWriter(sql),
    ];
    const hands: string[] = [];
    for (const [index, writer] of writers.entries()) {
      await withGuc(runtime(), writer.sessionHash, async (tx) => {
        const handRows = await tx<{ hand_id: string }[]>`
          select restricted.get_or_create_hand(${threadId}) as hand_id`;
        const handId = handRows[0]?.hand_id ?? "";
        hands.push(handId);
        await tx`
          insert into stitches
            (thread_id, hand_id, parent_stitch_id, seq, signature, display_pen_name, text, word_count, grapheme_count, count_unit)
          values (${threadId}, ${handId},
            (select id from stitches where thread_id = ${threadId} and seq = ${index}),
            ${index + 1}, 'named', ${writer.penName}, 'hello world', 2, 11, 'word')`;
        await tx`update threads set stitch_count = ${index + 1} where id = ${threadId}`;
        const again = await tx<{ hand_id: string }[]>`
          select restricted.get_or_create_hand(${threadId}) as hand_id`;
        expect(again[0]?.hand_id).toBe(handId);
      });
    }
    expect(new Set(hands).size).toBe(3);

    const stored = await sql<{ hand_id: string; first_seq: number; color_idx: number }[]>`
      select hand_id, first_seq, color_idx from restricted.hand_links
      where thread_id = ${threadId} order by first_seq`;
    expect(stored.map((r) => r.first_seq)).toEqual([1, 2, 3]);
    expect(stored.map((r) => r.color_idx)).toEqual([0, 1, 2]);

    const derived = await sql<{ hand_id: string; color_idx: number }[]>`
      select hand_id, ((row_number() over (order by min_seq) - 1) % 6)::int as color_idx
      from (
        select hand_id, min(seq) as min_seq from stitches
        where thread_id = ${threadId} group by hand_id
      ) ranked
      order by min_seq`;
    const storedByHand = new Map(stored.map((r) => [r.hand_id, r.color_idx]));
    for (const row of derived) {
      expect(storedByHand.get(row.hand_id)).toBe(row.color_idx);
    }
  });

  it("tombstones self completely and blocks user deletion (D-07/R7)", async () => {
    const sql = owner().sql;
    const writer = await seedWriter(sql, {
      userId: "del.user_1-x",
      name: "Deletable",
      timezone: "Europe/Paris",
      profile: {
        lastSignature: "named",
        readLanguages: ["en"],
        threadsStitched: 3,
        keptCount: 2,
      },
    });
    const threadId = await seedThread(sql);
    const handId = randomUUID();
    const stitchId = await seedStitch(sql, threadId, handId, 1, {
      penName: writer.penName,
    });
    await linkAuthor(sql, stitchId, writer.userId, "mut-del");
    await linkHand(sql, threadId, handId, writer.userId, 1, 0);

    await sql`
      update writer_profiles set legal_hold_at = date_trunc('minute', now())
      where user_id = ${writer.userId}`;
    await expectSqlError(
      withGuc(runtime(), writer.sessionHash, async (tx) => {
        await tx`select restricted.tombstone_self()`;
      }),
      "42501",
    );
    const surviving = await sql<{ n: number }[]>`
      select count(*)::int as n from restricted.author_links where writer_id = ${writer.userId}`;
    expect(surviving[0]?.n).toBe(1);
    await sql`
      update writer_profiles set legal_hold_at = null where user_id = ${writer.userId}`;

    const stale = await seedSession(sql, writer.userId, { ageMinutes: 11 });
    await expectSqlError(
      withGuc(runtime(), stale, async (tx) => {
        await tx`select restricted.tombstone_self()`;
      }),
      "42501",
    );

    await withGuc(runtime(), writer.sessionHash, async (tx) => {
      await tx`select restricted.tombstone_self()`;
    });
    const links = await sql<{ n: number }[]>`
      select
        (select count(*)::int from restricted.author_links where writer_id = ${writer.userId}) as n`;
    expect(links[0]?.n).toBe(0);
    const handsLeft = await sql<{ n: number }[]>`
      select count(*)::int as n from restricted.hand_links where writer_id = ${writer.userId}`;
    expect(handsLeft[0]?.n).toBe(0);
    const profile = await sql<
      {
        status: string; pen_name: string | null; timezone: string | null;
        terms_version: string | null; age_attested_at: Date | null;
        tz_changed_at: Date | null; last_signature: string | null;
        current_hand_mark_id: string | null; read_languages: string[];
        threads_stitched: number; kept_count: number; pen_name_skeleton: string;
      }[]
    >`
      select status, pen_name, timezone, terms_version, age_attested_at,
        tz_changed_at, last_signature, current_hand_mark_id, read_languages,
        threads_stitched, kept_count, pen_name_skeleton
      from writer_profiles where user_id = ${writer.userId}`;
    expect(profile[0]?.status).toBe("deleted");
    expect(profile[0]?.pen_name).toBeNull();
    expect(profile[0]?.timezone).toBeNull();
    expect(profile[0]?.terms_version).toBeNull();
    expect(profile[0]?.age_attested_at).toBeNull();
    expect(profile[0]?.tz_changed_at).toBeNull();
    expect(profile[0]?.last_signature).toBeNull();
    expect(profile[0]?.current_hand_mark_id).toBeNull();
    expect(profile[0]?.read_languages).toEqual([]);
    expect(profile[0]?.threads_stitched).toBe(0);
    expect(profile[0]?.kept_count).toBe(0);
    expect(profile[0]?.pen_name_skeleton).toBe(writer.skeleton);
    const user = await sql<{ email: string; name: string | null }[]>`
      select email, name from "user" where id = ${writer.userId}`;
    expect(user[0]?.email).toBe("deleted-del-user_1-x@deleted.invalid");
    expect(user[0]?.name).toBeNull();
    await expectSqlError(
      sql`delete from "user" where id = ${writer.userId}`,
      "23001",
    );
  });

  it("dedupes invited notifications on the partial unique (02a)", async () => {
    const sql = owner().sql;
    const w = await seedWriter(sql);
    const threadId = await seedThread(sql);
    await sql`
      insert into notifications (recipient_id, kind, thread_id)
      values (${w.userId}, 'invited', ${threadId})`;
    await expectSqlError(
      sql`
        insert into notifications (recipient_id, kind, thread_id)
        values (${w.userId}, 'invited', ${threadId})`,
      "23505",
    );
  });
});
