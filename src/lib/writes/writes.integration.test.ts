// Plan 05 integration suite (local Postgres via the plan 01
// harness, port 54105): publish concurrency/retry legs, spool
// boundary races, knot/auto-knot, keep/follow/invite/block/report
// matrices, read markers, deletion per-table asserts, and export.
// Seeds are written as the owner; cores under test run as
// app_runtime with a seeded session hash (the GUC the definers
// derive identity from), exactly like the plan 06 suite.
//
// The export route's recent-auth gate is plan 03's tested module;
// here it is stubbed at the module seam so the route's own mapping
// (200/401/403 + no-store) is exercised without a signed cookie.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { StitchedError } from "@/data/errors";
import { penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { canonicalEmail } from "@/lib/auth/canonical-email";
import { localDateInTimezone, type WriteDeps } from "./stitch";
import { openThreadCore } from "./open-thread";
import { addStitchCore } from "./stitch";
import { knotCore } from "./knot";
import { inviteCore } from "./invite";
import { toggleFollowCore, toggleKeepCore } from "./keep-follow";
import { blockCore, reportCore } from "./block-report";
import {
  markNotificationsReadCore,
  markThreadReadCore,
  setReadLanguagesCore,
} from "./read-markers";
import { buildMyExport, deleteAccountCore } from "./account";
import { setReadLanguages } from "@/data/actions";

const recentAuthStub = vi.hoisted(() => ({
  current: null as { userId: string; sessionTokenHash: string } | StitchedError | null,
}));

vi.mock("@/lib/auth/recent-auth", () => ({
  requireRecentAuth: async () => {
    const current = recentAuthStub.current;
    if (current instanceof StitchedError) throw current;
    if (current === null) throw new StitchedError("signed-out");
    return {
      userId: current.userId,
      sessionTokenHash: current.sessionTokenHash,
      sessionCreatedAt: new Date(),
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
    };
  },
}));

// Imported after the mock so the route binds the stubbed gate.
import { GET as exportGet } from "@/app/api/me/export/route";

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

function minute(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000);
}
function truncIso(d: Date = new Date()): string {
  return minute(d).toISOString();
}

type Event = { event: string; props: Record<string, unknown> };
type Spies = {
  events: Event[];
  invalidatedThreads: string[][];
  invalidatedWriters: string[];
};

type SeededWriter = {
  userId: string;
  penName: string;
  email: string;
  sessionHash: string;
  spies: Spies;
  deps: WriteDeps;
};

async function seedWriter(
  opts: {
    penName?: string;
    timezone?: string;
    status?: string;
    sessionAgeMinutes?: number;
    legalHold?: boolean;
  } = {},
): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = opts.penName ?? `pen ${randomUUID().slice(0, 8)}`;
  const email = `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  const age = opts.sessionAgeMinutes ?? 0;
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${email})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days',
      date_trunc('minute', now() - (${age}::int * interval '1 minute')))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
       status, role, terms_version, age_attested_at, legal_hold_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)}, ${["en"]},
      ${opts.timezone ?? "UTC"}, ${opts.status ?? "active"}, 'writer', 'v1',
      date_trunc('minute', now()),
      ${opts.legalHold ? truncIso() : null})`;
  const spies: Spies = { events: [], invalidatedThreads: [], invalidatedWriters: [] };
  const deps: WriteDeps = {
    sql: runtime().sql,
    writer: { userId, sessionTokenHash: sessionHash },
    trackAggregate: async (event, props) => {
      spies.events.push({ event, props: props as Record<string, unknown> });
    },
    invalidateThreads: (ids) => {
      spies.invalidatedThreads.push([...ids]);
    },
    invalidateWriter: (pen) => {
      spies.invalidatedWriters.push(pen);
    },
  };
  return { userId, penName, email, sessionHash, spies, deps };
}

async function scalar<T>(sql: Promise<T[]>): Promise<T | undefined> {
  return (await sql)[0];
}

function codeOf(error: unknown): string {
  return error instanceof StitchedError ? error.code : `non-stitched:${String(error)}`;
}

let mutationSeq = 0;
function mid(): string {
  mutationSeq += 1;
  return `mut-${randomUUID()}-${mutationSeq}`;
}

async function openSimple(
  writer: SeededWriter,
  text: string,
  opts: { signature?: "named" | "anonymous"; title?: string | null; tags?: string[] } = {},
) {
  return openThreadCore(
    {
      form: "fragment",
      title: opts.title ?? null,
      text,
      signature: opts.signature ?? "named",
      useSeed: false,
      tags: opts.tags ?? [],
      clientMutationId: mid(),
    },
    writer.deps,
  );
}

async function stitchSimple(
  writer: SeededWriter,
  threadId: string,
  text: string,
  opts: { signature?: "named" | "anonymous"; mutationId?: string } = {},
) {
  return addStitchCore(
    {
      threadId,
      text,
      signature: opts.signature ?? "named",
      clientMutationId: opts.mutationId ?? mid(),
    },
    writer.deps,
  );
}

describeDb("05 publish: open/stitch rules and post-commit duties", () => {
  it("opens a thread with tags, stamps events, and invalidates post-commit", async () => {
    const writer = await seedWriter();
    const thread = await openSimple(writer, "the harbour lights were still on", {
      title: "night harbour",
      tags: ["Sea Wall", "night"],
    });
    expect(thread.title).toBe("night harbour");
    expect(thread.tags).toEqual(["sea wall", "night"]);
    expect(thread.stitches).toHaveLength(1);
    expect(thread.stitches[0]?.isMine).toBe(true);
    expect(thread.stitches[0]?.penName).toBe(writer.penName);

    const row = await scalar(
      owner().sql<{ bucket: string; stitch_count: number; opener_hand_id: string }[]>`
        select bucket, stitch_count, opener_hand_id from threads where id = ${thread.id}`,
    );
    expect(row?.bucket).toBe("just-opened");
    expect(row?.stitch_count).toBe(1);
    expect(row?.opener_hand_id).toBe(thread.stitches[0]?.hand);

    expect(writer.spies.invalidatedThreads).toEqual([[thread.id]]);
    expect(writer.spies.events).toEqual([
      { event: "thread_opened", props: { form: "fragment", lang: "en" } },
      {
        event: "stitch_published",
        props: { signature: "named", form: "fragment", lang: "en", count_bucket: "2-10" },
      },
    ]);
  });

  it("rejects invalid tags, overlong titles, forbidden text, and wordless text pre-transaction", async () => {
    const writer = await seedWriter();
    await expect(
      openThreadCore(
        {
          form: "fragment", title: null, text: "some opening words here",
          signature: "named", useSeed: false, tags: ["bad!tag", "ok"],
          clientMutationId: mid(),
        },
        writer.deps,
      ),
    ).rejects.toMatchObject({ code: "invalid-tags" });
    await expect(
      openThreadCore(
        {
          form: "fragment", title: "one two three four five six seven",
          text: "some opening words here", signature: "named", useSeed: false,
          tags: [], clientMutationId: mid(),
        },
        writer.deps,
      ),
    ).rejects.toMatchObject({ code: "too-long" });
    await expect(
      openSimple(writer, "bad\u0007text here"),
    ).rejects.toMatchObject({ code: "not-allowed" });
    await expect(openSimple(writer, "!!! ???")).rejects.toMatchObject({ code: "no-words" });
    const count = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from stitches s
      join restricted.author_links al on al.stitch_id = s.id
      where al.writer_id = ${writer.userId}`);
    expect(count?.n).toBe(0);
  });

  it("enforces twice-in-row, max-per-hand, and the signature lock", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "first words on the page", { signature: "anonymous" });
    // Twice in a row: the opener's hand wrote the last stitch. The
    // D-52 order verdicts the signature lock first, so the twice
    // proof uses the locked (anonymous) signature; a named attempt
    // here would refuse not-allowed before twice-in-row.
    await expect(
      stitchSimple(a, thread.id, "second by same hand", { signature: "anonymous" }),
    ).rejects.toMatchObject({
      code: "twice-in-row",
    });
    await stitchSimple(b, thread.id, "a reply from elsewhere");
    // Signature lock: a's hand opened anonymous in this thread.
    await expect(
      stitchSimple(a, thread.id, "now signed with my name", { signature: "named" }),
    ).rejects.toMatchObject({ code: "not-allowed" });
    await stitchSimple(a, thread.id, "still anonymous here", { signature: "anonymous" });
    await stitchSimple(b, thread.id, "and one more reply");
    // a now has two stitches in the thread.
    await expect(
      stitchSimple(a, thread.id, "a third try", { signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "max-per-hand" });
  });

  it("updates last_signature and threads_stitched (first named only) on publish", async () => {
    const writer = await seedWriter();
    const other = await seedWriter();
    const thread = await openSimple(writer, "opening under my name");
    let profile = await scalar(
      owner().sql<{ last_signature: string | null; threads_stitched: number }[]>`
        select last_signature, threads_stitched from writer_profiles
        where user_id = ${writer.userId}`,
    );
    expect(profile?.last_signature).toBe("named");
    expect(profile?.threads_stitched).toBe(1);
    await stitchSimple(other, thread.id, "a named reply follows");
    await stitchSimple(writer, thread.id, "second named stitch here");
    profile = await scalar(
      owner().sql<{ last_signature: string | null; threads_stitched: number }[]>`
        select last_signature, threads_stitched from writer_profiles
        where user_id = ${writer.userId}`,
    );
    expect(profile?.threads_stitched).toBe(1);
    const anon = await openSimple(writer, "an anonymous opening elsewhere", {
      signature: "anonymous",
    });
    profile = await scalar(
      owner().sql<{ last_signature: string | null; threads_stitched: number }[]>`
        select last_signature, threads_stitched from writer_profiles
        where user_id = ${writer.userId}`,
    );
    expect(profile?.last_signature).toBe("anonymous");
    expect(anon.stitches[0]?.penName).toBeNull();
  });

  it("moves the bucket just-opened -> moving -> nearly-knotted at counts 2/3/5", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const bucketOf = async (threadId: string) =>
      (await scalar(owner().sql<{ bucket: string }[]>`
        select bucket from threads where id = ${threadId}`))?.bucket;
    const thread = await openSimple(a, "bucket walk begins here");
    expect(await bucketOf(thread.id)).toBe("just-opened");
    await stitchSimple(b, thread.id, "second stitch arrives");
    expect(await bucketOf(thread.id)).toBe("just-opened");
    await stitchSimple(c, thread.id, "third stitch arrives");
    expect(await bucketOf(thread.id)).toBe("moving");
    await stitchSimple(a, thread.id, "fourth stitch arrives");
    await stitchSimple(b, thread.id, "fifth stitch arrives");
    expect(await bucketOf(thread.id)).toBe("nearly-knotted");
  });
});

describeDb("05 publish: retry safety and concurrency", () => {
  it("addStitch retry with the same clientMutationId returns the same stitch, debited once", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "retry safety opening here");
    const mutationId = mid();
    const first = await stitchSimple(b, thread.id, "one two three four", { mutationId });
    const spoolBefore = await scalar(owner().sql<{ units_used: number }[]>`
      select units_used from daily_spool
      where user_id = ${b.userId} and unit = 'word'`);
    expect(spoolBefore?.units_used).toBe(4);
    // b's last stitch is its own: without replay-first this would be twice-in-row.
    const retried = await stitchSimple(b, thread.id, "one two three four", { mutationId });
    expect(retried.id).toBe(first.id);
    const spoolAfter = await scalar(owner().sql<{ units_used: number }[]>`
      select units_used from daily_spool
      where user_id = ${b.userId} and unit = 'word'`);
    expect(spoolAfter?.units_used).toBe(4);
    const rows = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from stitches where thread_id = ${thread.id}`);
    expect(rows?.n).toBe(2);
  });

  it("openThread retry with the same clientMutationId returns the same thread, one row", async () => {
    const writer = await seedWriter();
    const mutationId = mid();
    const input = {
      form: "fragment" as const, title: null, text: "retry opening words",
      signature: "named" as const, useSeed: false, tags: [] as string[],
      clientMutationId: mutationId,
    };
    const first = await openThreadCore(input, writer.deps);
    const retried = await openThreadCore(input, writer.deps);
    expect(retried.id).toBe(first.id);
    const links = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from restricted.author_links
      where writer_id = ${writer.userId} and client_mutation_id = ${mutationId}`);
    expect(links?.n).toBe(1);
    const threadRows = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from threads where id = ${first.id}`);
    expect(threadRows?.n).toBe(1);
  });

  it("concurrent duplicate openThread: one survives, loser returns the winner's ids", async () => {
    const writer = await seedWriter();
    const mutationId = mid();
    const mk = () =>
      openThreadCore(
        {
          form: "fragment", title: null, text: "racing opening words",
          signature: "named", useSeed: false, tags: [],
          clientMutationId: mutationId,
        },
        writer.deps,
      );
    const results = await Promise.allSettled([mk(), mk()]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const ids = results.map((r) => (r.status === "fulfilled" ? r.value.id : ""));
    expect(ids[0]).toBe(ids[1]);
    const links = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from restricted.author_links
      where writer_id = ${writer.userId} and client_mutation_id = ${mutationId}`);
    expect(links?.n).toBe(1);
    const stitches = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from stitches where thread_id = ${ids[0]}`);
    expect(stitches?.n).toBe(1);
  });

  it("concurrent stitches by two writers get unique seqs; same-writer race loses as twice-in-row", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const thread = await openSimple(a, "concurrent opening words");
    const [r1, r2] = await Promise.allSettled([
      stitchSimple(b, thread.id, "bravo enters first"),
      stitchSimple(c, thread.id, "charlie enters second"),
    ]);
    // Serialised on the thread row: both land (different hands), seqs unique.
    expect(r1.status).toBe("fulfilled");
    expect(r2.status).toBe("fulfilled");
    const seqs = (await owner().sql<{ seq: number }[]>`
      select seq from stitches where thread_id = ${thread.id} order by seq`) .map((r) => r.seq);
    expect(seqs).toEqual([1, 2, 3]);

    // Put A's hand last so B's racing pair starts from a legal stitch.
    await stitchSimple(a, thread.id, "alpha answers now");
    const race = await Promise.allSettled([
      stitchSimple(b, thread.id, "same hand racing one"),
      stitchSimple(b, thread.id, "same hand racing two"),
    ]);
    const fulfilled = race.filter((r) => r.status === "fulfilled");
    const rejected = race.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(codeOf((rejected[0] as PromiseRejectedResult).reason)).toBe("twice-in-row");
  });

  it("knot vs stitch race leaves a consistent knotted thread", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const thread = await openSimple(a, "race to the knot opening");
    await stitchSimple(b, thread.id, "second stitch in place");
    await stitchSimple(c, thread.id, "third stitch in place");
    const [knotResult, stitchResult] = await Promise.allSettled([
      knotCore(thread.id, a.deps),
      stitchSimple(b, thread.id, "late stitch racing knot"),
    ]);
    expect(knotResult.status).toBe("fulfilled");
    if (stitchResult.status === "rejected") {
      expect(codeOf(stitchResult.reason)).toBe("knotted");
    }
    const row = await scalar(owner().sql<{ stitch_count: number; knotted_at: string | null }[]>`
      select stitch_count, knotted_at from threads where id = ${thread.id}`);
    expect(row?.knotted_at).not.toBeNull();
    const actual = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from stitches where thread_id = ${thread.id}`);
    expect(actual?.n).toBe(row?.stitch_count);
  });
});

describeDb("05 publish: spool, char mode, hidden and banned writers", () => {
  async function seedSpool(writer: SeededWriter, unit: string, used: number) {
    const localDate = localDateInTimezone(new Date(), "UTC");
    await owner().sql`
      insert into daily_spool (user_id, local_date, unit, units_used)
      values (${writer.userId}, ${localDate}::date, ${unit}, ${used})
      on conflict (user_id, local_date, unit)
      do update set units_used = excluded.units_used`;
  }

  it("spool boundary: the 100th word succeeds, the next refuses no-words", async () => {
    const writer = await seedWriter();
    await seedSpool(writer, "word", 99);
    await openSimple(writer, "boundary");
    await expect(openSimple(writer, "overflow")).rejects.toMatchObject({ code: "no-words" });
  });

  it("spool race at the boundary: exactly one concurrent publish succeeds", async () => {
    const writer = await seedWriter();
    await seedSpool(writer, "word", 99);
    const results = await Promise.allSettled([
      openSimple(writer, "raceone"),
      openSimple(writer, "racetwo"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(codeOf((rejected[0] as PromiseRejectedResult).reason)).toBe("no-words");
    const spool = await scalar(owner().sql<{ units_used: number }[]>`
      select units_used from daily_spool
      where user_id = ${writer.userId} and unit = 'word'`);
    expect(spool?.units_used).toBe(100);
  });

  it("char stitches store word_count 0, debit the char spool, and cap at 120", async () => {
    const writer = await seedWriter();
    const text120 = "あ".repeat(120);
    const thread = await openSimple(writer, text120);
    const row = await scalar(owner().sql<{
      word_count: number; grapheme_count: number; count_unit: string;
    }[]>`
      select word_count, grapheme_count, count_unit from stitches
      where thread_id = ${thread.id}`);
    expect(row).toMatchObject({ word_count: 0, grapheme_count: 120, count_unit: "char" });
    const spool = await scalar(owner().sql<{ units_used: number }[]>`
      select units_used from daily_spool
      where user_id = ${writer.userId} and unit = 'char'`);
    expect(spool?.units_used).toBe(120);
    await expect(openSimple(writer, "あ".repeat(121))).rejects.toMatchObject({ code: "too-long" });
  });

  it("publishing into a hidden thread refuses not-allowed", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "soon to be hidden opening");
    await owner().sql`
      update threads set hidden_at = ${truncIso()}::timestamptz where id = ${thread.id}`;
    await expect(stitchSimple(b, thread.id, "cannot land here")).rejects.toMatchObject({
      code: "not-allowed",
    });
  });

  it("a writer banned mid-session rejects inside the transaction", async () => {
    const writer = await seedWriter();
    await openSimple(writer, "before the ban words");
    await owner().sql`
      update writer_profiles set status = 'banned' where user_id = ${writer.userId}`;
    await expect(openSimple(writer, "after the ban words")).rejects.toMatchObject({
      code: "not-allowed",
    });
    const links = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from restricted.author_links
      where writer_id = ${writer.userId}`);
    expect(links?.n).toBe(1);
  });
});

describeDb("05 knot, auto-knot, and notification fan-out", () => {
  it("only the opener knots, at three or more stitches, with fan-out and event", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const thread = await openSimple(a, "knot me gently now", { title: "the knot test" });
    await expect(knotCore(thread.id, a.deps)).rejects.toMatchObject({ code: "not-allowed" });
    await stitchSimple(b, thread.id, "second stitch lands");
    await stitchSimple(c, thread.id, "third stitch lands");
    await expect(knotCore(thread.id, b.deps)).rejects.toMatchObject({ code: "not-allowed" });
    await expect(knotCore(randomUUID(), a.deps)).rejects.toMatchObject({ code: "not-found" });
    const eventsBefore = a.spies.events.length;
    await knotCore(thread.id, a.deps);
    const row = await scalar(owner().sql<{ knotted_at: string | null }[]>`
      select knotted_at from threads where id = ${thread.id}`);
    expect(row?.knotted_at).not.toBeNull();
    const notifs = await owner().sql`
      select recipient_id, kind, actor_pen_name, thread_label from notifications
      where thread_id = ${thread.id} and kind = 'knotted' order by recipient_id`;
    expect(notifs).toHaveLength(2);
    expect(notifs.every((n) => n.actor_pen_name === null && n.thread_label === "the knot test")).toBe(true);
    expect(a.spies.events.slice(eventsBefore)).toEqual([
      { event: "thread_knotted", props: { auto: false } },
    ]);
    expect(a.spies.invalidatedThreads.at(-1)).toEqual([thread.id]);
    await expect(knotCore(thread.id, a.deps)).rejects.toMatchObject({ code: "not-allowed" });
    await expect(stitchSimple(b, thread.id, "too late to add")).rejects.toMatchObject({
      code: "knotted",
    });
  });

  it("auto-knots at eight stitches and fans out stitched + knotted rows with stamps", async () => {
    const writers = [await seedWriter(), await seedWriter(), await seedWriter(), await seedWriter()];
    const [a, b, c, d] = writers as [SeededWriter, SeededWriter, SeededWriter, SeededWriter];
    const thread = await openSimple(a, "eight stitches fill the page");
    await stitchSimple(b, thread.id, "bravo adds a line");
    await stitchSimple(c, thread.id, "charlie adds a line");
    await stitchSimple(d, thread.id, "delta adds a line");
    await stitchSimple(a, thread.id, "alpha returns once more");
    await stitchSimple(b, thread.id, "bravo returns once more");
    await stitchSimple(c, thread.id, "charlie returns once more");
    const bEventsBefore = b.spies.events.length;
    await stitchSimple(d, thread.id, "delta closes the thread");
    const row = await scalar(owner().sql<{ stitch_count: number; knotted_at: string | null }[]>`
      select stitch_count, knotted_at from threads where id = ${thread.id}`);
    expect(row?.stitch_count).toBe(8);
    expect(row?.knotted_at).not.toBeNull();
    expect(d.spies.events.at(-1)).toEqual({ event: "thread_knotted", props: { auto: true } });
    expect(b.spies.events.length).toBe(bEventsBefore);

    const stitched = await owner().sql`
      select recipient_id, actor_pen_name, stitch_lead, thread_label, color_seq
      from notifications where thread_id = ${thread.id} and kind = 'stitched'`;
    // seq2 (b) -> a; seq3 (c) -> a,b; seq4 (d) -> a,b,c; seq5 (a) -> b,c,d;
    // seq6 (b) -> a,c,d; seq7 (c) -> a,b,d; seq8 (d) -> a,b,c. Total 18.
    expect(stitched).toHaveLength(18);
    const firstReply = stitched.find((n) => n.recipient_id === a.userId && n.stitch_lead === "bravo adds a line");
    expect(firstReply?.actor_pen_name).toBe(b.penName);
    expect(firstReply?.thread_label).toBe("eight stitches fill the page");
    expect(firstReply?.color_seq).toBe(2);
    const knotted = await owner().sql`
      select recipient_id from notifications
      where thread_id = ${thread.id} and kind = 'knotted'`;
    expect(knotted).toHaveLength(3);
    expect(knotted.map((n) => n.recipient_id).sort()).toEqual(
      [a.userId, b.userId, c.userId].sort(),
    );
  });

  it("anonymous stitches fan out with a null actor pen name", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "anonymous opening words");
    await stitchSimple(b, thread.id, "quiet reply follows", { signature: "anonymous" });
    const rows = await owner().sql`
      select actor_pen_name, stitch_lead, color_seq from notifications
      where thread_id = ${thread.id} and kind = 'stitched'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_pen_name).toBeNull();
    expect(rows[0]?.stitch_lead).toBe("quiet reply follows");
    expect(rows[0]?.color_seq).toBe(2);
  });
});

describeDb("05 keep/follow/block/report/read-marker actions", () => {
  it("toggleKeep moves threads.keep_count exactly and never writer kept_count", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const thread = await openSimple(a, "keep count opening words");
    const result = await toggleKeepCore(thread.id, b.deps);
    expect(result).toBeUndefined();
    let row = await scalar(owner().sql<{ keep_count: number }[]>`
      select keep_count from threads where id = ${thread.id}`);
    expect(row?.keep_count).toBe(1);
    const kept = await scalar(owner().sql<{ created_at: string; kept_count: number }[]>`
      select k.created_at, wp.kept_count from keeps k
      join writer_profiles wp on wp.user_id = k.user_id
      where k.user_id = ${b.userId} and k.thread_id = ${thread.id}`);
    expect(kept?.kept_count).toBe(0);
    expect(new Date(kept?.created_at ?? "").getUTCSeconds()).toBe(0);
    // A new participant joins, then the untoggle still decrements by one.
    await stitchSimple(c, thread.id, "a late participant joins");
    await toggleKeepCore(thread.id, b.deps);
    row = await scalar(owner().sql<{ keep_count: number }[]>`
      select keep_count from threads where id = ${thread.id}`);
    expect(row?.keep_count).toBe(0);
    await expect(toggleKeepCore(randomUUID(), b.deps)).rejects.toMatchObject({
      code: "not-found",
    });
  });

  it("toggleFollow refuses invisible names with the identical generic code", async () => {
    const a = await seedWriter();
    const hidden = await seedWriter();
    const thread = await openSimple(hidden, "hidden only opening words");
    const stitchRow = await scalar(owner().sql<{ id: string }[]>`
      select id from stitches where thread_id = ${thread.id}`);
    await owner().sql`
      update stitches set hidden_at = ${truncIso()}::timestamptz where id = ${stitchRow?.id as string}`;
    const hiddenCode = await toggleFollowCore(hidden.penName, a.deps).catch((e) => codeOf(e));
    const missingCode = await toggleFollowCore("no such writer", a.deps).catch((e) => codeOf(e));
    const selfCode = await toggleFollowCore(a.penName, a.deps).catch((e) => codeOf(e));
    expect(hiddenCode).toBe("not-allowed");
    expect(missingCode).toBe(hiddenCode);
    expect(selfCode).toBe(hiddenCode);

    const visible = await seedWriter();
    await openSimple(visible, "a visible opening to follow");
    await toggleFollowCore(visible.penName, a.deps);
    const follows = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from follows
      where follower_id = ${a.userId} and following_id = ${visible.userId}`);
    expect(follows?.n).toBe(1);
    await toggleFollowCore(visible.penName, a.deps);
    const gone = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from follows
      where follower_id = ${a.userId} and following_id = ${visible.userId}`);
    expect(gone?.n).toBe(0);
  });

  it("block is add-only, refuses own and nonexistent hands generically", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "blocking opening words");
    const reply = await stitchSimple(b, thread.id, "hands to block here");
    await blockCore({ threadId: thread.id, hand: reply.hand }, a.deps);
    await blockCore({ threadId: thread.id, hand: reply.hand }, a.deps);
    const rows = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from thread_blocks where blocker_id = ${a.userId}`);
    expect(rows?.n).toBe(1);
    await expect(
      blockCore({ threadId: thread.id, hand: thread.stitches[0]?.hand as string }, a.deps),
    ).rejects.toMatchObject({ code: "not-allowed" });
    await expect(
      blockCore({ threadId: thread.id, hand: randomUUID() }, a.deps),
    ).rejects.toMatchObject({ code: "not-allowed" });
  });

  it("report files the exact v1 row shape and refuses duplicates as not-allowed", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(b, "reportable opening words");
    await reportCore(thread.stitches[0]?.id as string, a.deps);
    const row = await scalar(owner().sql<{
      reporter_id: string; stitch_id: string; hand_mark_id: string | null;
      reason_code: string; note: string | null; status: string; created_at: string;
    }[]>`
      select reporter_id, stitch_id, hand_mark_id, reason_code, note, status, created_at
      from reports where reporter_id = ${a.userId}`);
    expect(row?.reporter_id).toBe(a.userId);
    expect(row?.stitch_id).toBe(thread.stitches[0]?.id);
    expect(row?.hand_mark_id).toBeNull();
    expect(row?.reason_code).toBe("unspecified");
    expect(row?.note).toBeNull();
    expect(row?.status).toBe("open");
    expect(new Date(row?.created_at ?? "").getUTCSeconds()).toBe(0);
    await expect(reportCore(thread.stitches[0]?.id as string, a.deps)).rejects.toMatchObject({
      code: "not-allowed",
    });
    await expect(reportCore(randomUUID(), a.deps)).rejects.toMatchObject({ code: "not-found" });
  });

  it("markThreadRead advances only; markNotificationsRead stamps read_at", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const thread = await openSimple(a, "read marker opening words");
    const s2 = await stitchSimple(b, thread.id, "second stitch to read");
    await markThreadReadCore(thread.id, a.deps);
    let marker = await scalar(owner().sql<{ seq: number; last_stitch_id: string }[]>`
      select seq, last_stitch_id from read_markers
      where user_id = ${a.userId} and thread_id = ${thread.id}`);
    expect(marker?.seq).toBe(2);
    expect(marker?.last_stitch_id).toBe(s2.id);
    const s3 = await stitchSimple(c, thread.id, "third stitch arrives");
    await markThreadReadCore(thread.id, a.deps);
    marker = await scalar(owner().sql<{ seq: number; last_stitch_id: string }[]>`
      select seq, last_stitch_id from read_markers
      where user_id = ${a.userId} and thread_id = ${thread.id}`);
    expect(marker?.seq).toBe(3);
    // A stale second call never moves the marker backwards.
    await markThreadReadCore(thread.id, a.deps);
    marker = await scalar(owner().sql<{ seq: number; last_stitch_id: string }[]>`
      select seq, last_stitch_id from read_markers
      where user_id = ${a.userId} and thread_id = ${thread.id}`);
    expect(marker?.seq).toBe(3);
    expect(marker?.last_stitch_id).toBe(s3.id);
    await expect(markThreadReadCore(randomUUID(), a.deps)).rejects.toMatchObject({
      code: "not-found",
    });

    await markNotificationsReadCore(a.deps);
    const unread = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from notifications
      where recipient_id = ${a.userId} and read_at is null`);
    expect(unread?.n).toBe(0);
    const stamped = await scalar(owner().sql<{ read_at: string }[]>`
      select read_at from notifications where recipient_id = ${a.userId} limit 1`);
    expect(new Date(stamped?.read_at ?? "").getUTCSeconds()).toBe(0);
  });

  it("setReadLanguages dedupes primaries and refuses non-domain entries", async () => {
    const writer = await seedWriter();
    await setReadLanguagesCore(["en", "ja", "en", "es-MX"], writer.deps);
    const row = await scalar(owner().sql<{ read_languages: string[] }[]>`
      select read_languages from writer_profiles where user_id = ${writer.userId}`);
    expect(row?.read_languages).toEqual(["en", "ja", "es"]);
    await expect(setReadLanguagesCore(["xx"], writer.deps)).rejects.toMatchObject({
      code: "not-allowed",
    });
    await expect(setReadLanguagesCore(["english!!"], writer.deps)).rejects.toMatchObject({
      code: "not-allowed",
    });
  });

  it("setReadLanguages signed-out answers signed-out at the action seam", async () => {
    await expect(setReadLanguages(["en"], new Headers())).rejects.toMatchObject({
      code: "signed-out",
    });
  });
});

describeDb("05 invite matrix (uniform void success)", () => {
  async function inviteCount(inviteeId: string): Promise<number> {
    return (await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from invites where invitee_id = ${inviteeId}`))?.n ?? -1;
  }
  async function invitedNotifs(inviteeId: string) {
    return owner().sql`
      select actor_pen_name, stitch_id, stitch_lead, color_seq, thread_label
      from notifications where recipient_id = ${inviteeId} and kind = 'invited'`;
  }

  it("unknown, ineligible, self, and non-participant invites silently drop", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const outsider = await seedWriter();
    const stranger = await seedWriter();
    const thread = await openSimple(a, "invite matrix opening words");
    await stitchSimple(b, thread.id, "b is in this thread");

    // Unknown name.
    await expect(inviteCore({ threadId: thread.id, penName: "no such pen" }, a.deps)).resolves.toBeUndefined();
    // Ineligible: stranger is known but neither followed by a nor named here.
    await inviteCore({ threadId: thread.id, penName: stranger.penName }, a.deps);
    expect(await inviteCount(stranger.userId)).toBe(0);
    // Self-invite.
    await inviteCore({ threadId: thread.id, penName: a.penName }, a.deps);
    expect(await inviteCount(a.userId)).toBe(0);
    // Non-participant inviter (outsider has no hand in the thread).
    await inviteCore({ threadId: thread.id, penName: b.penName }, outsider.deps);
    expect(await inviteCount(b.userId)).toBe(0);
    expect(await invitedNotifs(b.userId)).toHaveLength(0);
  });

  it("eligible invite inserts one row + notification; duplicate and blocked drop silently", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "eligible invite opening", { title: "come in" });
    await stitchSimple(b, thread.id, "b wrote in this thread");
    await inviteCore({ threadId: thread.id, penName: b.penName }, a.deps);
    expect(await inviteCount(b.userId)).toBe(1);
    const notifs = await invitedNotifs(b.userId);
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.actor_pen_name).toBe(a.penName);
    expect(notifs[0]?.stitch_id).toBeNull();
    expect(notifs[0]?.stitch_lead).toBeNull();
    expect(notifs[0]?.color_seq).toBeNull();
    expect(notifs[0]?.thread_label).toBe("come in");
    // Already invited: still exactly one row.
    await inviteCore({ threadId: thread.id, penName: b.penName }, a.deps);
    expect(await inviteCount(b.userId)).toBe(1);
  });

  it("anonymous-in-thread inviter is not named on the invited notification", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "quiet invite opening", { signature: "anonymous" });
    // B is eligible by a named stitch; A has only an anonymous one here.
    await stitchSimple(b, thread.id, "b answered by name");
    await inviteCore({ threadId: thread.id, penName: b.penName }, a.deps);
    const notifs = await invitedNotifs(b.userId);
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.actor_pen_name).toBeNull();
    expect(notifs[0]?.thread_label).toBe("quiet invite opening");
  });

  it("pending cap (5 in 7 days) and blocked inviter drop silently", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "capped invite opening words");
    const bStitch = await stitchSimple(b, thread.id, "b is named in thread");
    // Seed five pending invites for b from other threads/inviters.
    for (let i = 0; i < 5; i += 1) {
      const seederThread = await openSimple(a, `seed thread number ${i} here`);
      await owner().sql`
        insert into invites (thread_id, inviter_id, invitee_id, created_at)
        values (${seederThread.id}, ${a.userId}, ${b.userId}, ${truncIso()}::timestamptz)`;
    }
    expect(await inviteCount(b.userId)).toBe(5);
    await inviteCore({ threadId: thread.id, penName: b.penName }, a.deps);
    expect(await inviteCount(b.userId)).toBe(5);

    // Fresh pair for the blocked case: b2 has a named stitch, a2 blocks... b2 blocks a2's hand.
    const a2 = await seedWriter();
    const b2 = await seedWriter();
    const thread2 = await openSimple(a2, "blocked invite opening words");
    await stitchSimple(b2, thread2.id, "b2 named in thread two");
    await blockCore({ threadId: thread2.id, hand: thread2.stitches[0]?.hand as string }, b2.deps);
    void bStitch;
    await inviteCore({ threadId: thread2.id, penName: b2.penName }, a2.deps);
    expect(await inviteCount(b2.userId)).toBe(0);
    expect(await invitedNotifs(b2.userId)).toHaveLength(0);
  });

  it("followed invitee is eligible without a named stitch in the thread", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    await openSimple(b, "b elsewhere opening words");
    await toggleFollowCore(b.penName, a.deps);
    const thread = await openSimple(a, "follow invite opening words");
    await inviteCore({ threadId: thread.id, penName: b.penName }, a.deps);
    expect(await inviteCount(b.userId)).toBe(1);
  });
});

describeDb("05 deletion (D-07 per-table asserts)", () => {
  it("runs the full enumerated deletion and tombstones the profile", async () => {
    const w = await seedWriter({ timezone: "Asia/Tokyo" });
    const other = await seedWriter();
    const third = await seedWriter();

    // Hand mark v1 (seeded) pinned as current.
    const markId = randomUUID();
    await owner().sql`
      insert into hand_marks (id, user_id, version, width, height, strokes)
      values (${markId}, ${w.userId}, 1, 10, 10,
        ${JSON.stringify([[0, 0, 10, 0, 10, 10, 0, 10]])}::jsonb)`;
    await owner().sql`
      update writer_profiles set current_hand_mark_id = ${markId}
      where user_id = ${w.userId}`;

    // W named in other's thread (notified to other with W's pen name),
    // anon opening of W's own thread, keeps, follows both ways, block,
    // invite sent + received, report filed, auth rows.
    const otherThread = await openSimple(other, "other opening words here");
    const wNamed = await stitchSimple(w, otherThread.id, "w signs this reply");
    expect(wNamed.handMark?.id).toBe(markId);
    const wThread = await openSimple(w, "w anonymous opening here", { signature: "anonymous" });
    await stitchSimple(other, wThread.id, "other replies to w");
    await toggleKeepCore(otherThread.id, w.deps);
    await toggleFollowCore(other.penName, w.deps);
    await toggleFollowCore(w.penName, other.deps);
    await blockCore(
      { threadId: wThread.id, hand: wThread.stitches[0]?.hand as string },
      other.deps,
    );
    // W as blocker too, so the thread_blocks zero-row assert bites.
    const thirdStitch = await stitchSimple(third, otherThread.id, "third joins later");
    await blockCore({ threadId: otherThread.id, hand: thirdStitch.hand }, w.deps);
    await inviteCore({ threadId: otherThread.id, penName: w.penName }, other.deps);
    await reportCore(otherThread.stitches[0]?.id as string, w.deps);
    await owner().sql`
      insert into account (id, account_id, provider_id, user_id)
      values (${`acc-${randomUUID()}`}, ${w.email}, 'credential', ${w.userId})`;
    await owner().sql`
      insert into verification (id, identifier, value, expires_at)
      values (${`ver-${randomUUID()}`}, ${canonicalEmail(w.email)}, 'x',
        ${truncIso()}::timestamptz + interval '1 hour')`;
    await owner().sql`
      insert into passkey (id, public_key, user_id, credential_id, device_type)
      values (${`pk-${randomUUID()}`}, 'pubkey', ${w.userId},
        ${`cred-${randomUUID()}`}, 'single')`;

    const keepCountBefore = await scalar(owner().sql<{ keep_count: number }[]>`
      select keep_count from threads where id = ${otherThread.id}`);

    await deleteAccountCore(w.deps);

    // Named stitches anonymised, text kept; anon text preserved.
    const named = await scalar(owner().sql<{
      signature: string; display_pen_name: string | null;
      hand_mark_id: string | null; text: string;
    }[]>`
      select signature, display_pen_name, hand_mark_id, text from stitches
      where id = ${wNamed.id}`);
    expect(named).toMatchObject({
      signature: "anonymous", display_pen_name: null, hand_mark_id: null,
      text: "w signs this reply",
    });
    const anon = await scalar(owner().sql<{ text: string }[]>`
      select text from stitches where id = ${wThread.stitches[0]?.id}`);
    expect(anon?.text).toBe("w anonymous opening here");

    // keep_count decremented; actor pen names and reporter links nulled.
    const keepAfter = await scalar(owner().sql<{ keep_count: number }[]>`
      select keep_count from threads where id = ${otherThread.id}`);
    expect(keepAfter?.keep_count).toBe((keepCountBefore?.keep_count ?? 1) - 1);
    const actorRows = await owner().sql`
      select actor_pen_name from notifications where actor_pen_name = ${w.penName}`;
    expect(actorRows).toHaveLength(0);
    const reportRow = await scalar(owner().sql<{ reporter_id: string | null }[]>`
      select reporter_id from reports where stitch_id = ${otherThread.stitches[0]?.id}`);
    expect(reportRow?.reporter_id).toBeNull();

    // Zero rows remain for the caller everywhere enumerated.
    const zeroChecks: [string, () => Promise<readonly unknown[]>][] = [
      ["daily_spool", async () => owner().sql`select 1 as x from daily_spool where user_id = ${w.userId}`],
      ["follows out", async () => owner().sql`select 1 as x from follows where follower_id = ${w.userId}`],
      ["follows in", async () => owner().sql`select 1 as x from follows where following_id = ${w.userId}`],
      ["keeps", async () => owner().sql`select 1 as x from keeps where user_id = ${w.userId}`],
      ["thread_blocks", async () => owner().sql`select 1 as x from thread_blocks where blocker_id = ${w.userId}`],
      ["read_markers", async () => owner().sql`select 1 as x from read_markers where user_id = ${w.userId}`],
      ["notifications", async () => owner().sql`select 1 as x from notifications where recipient_id = ${w.userId}`],
      ["invites sent", async () => owner().sql`select 1 as x from invites where inviter_id = ${w.userId}`],
      ["invites recv", async () => owner().sql`select 1 as x from invites where invitee_id = ${w.userId}`],
      ["hand_marks", async () => owner().sql`select 1 as x from hand_marks where user_id = ${w.userId}`],
      ["passkey", async () => owner().sql`select 1 as x from passkey where user_id = ${w.userId}`],
      ["account", async () => owner().sql`select 1 as x from account where user_id = ${w.userId}`],
      ["verification", async () => owner().sql`select 1 as x from verification where identifier = ${canonicalEmail(w.email)}`],
      ["session", async () => owner().sql`select 1 as x from "session" where user_id = ${w.userId}`],
      ["author_links", async () => owner().sql`select 1 as x from restricted.author_links where writer_id = ${w.userId}`],
      ["hand_links", async () => owner().sql`select 1 as x from restricted.hand_links where writer_id = ${w.userId}`],
    ];
    for (const [label, query] of zeroChecks) {
      expect(await query(), label).toHaveLength(0);
    }

    // Profile tombstone: skeleton sole retained personal column.
    const profile = await scalar(owner().sql<{
      status: string; pen_name: string | null; pen_name_skeleton: string;
      timezone: string | null; read_languages: string[];
      last_signature: string | null; current_hand_mark_id: string | null;
      terms_version: string | null; age_attested_at: string | null;
      tz_changed_at: string | null; threads_stitched: number; kept_count: number;
    }[]>`
      select status, pen_name, pen_name_skeleton, timezone, read_languages,
             last_signature, current_hand_mark_id, terms_version,
             age_attested_at, tz_changed_at, threads_stitched, kept_count
      from writer_profiles where user_id = ${w.userId}`);
    expect(profile?.status).toBe("deleted");
    expect(profile?.pen_name).toBeNull();
    expect(profile?.pen_name_skeleton).toBe(penNameSkeleton(w.penName));
    expect(profile?.timezone).toBeNull();
    expect(profile?.read_languages).toEqual([]);
    expect(profile?.last_signature).toBeNull();
    expect(profile?.current_hand_mark_id).toBeNull();
    expect(profile?.terms_version).toBeNull();
    expect(profile?.age_attested_at).toBeNull();
    expect(profile?.tz_changed_at).toBeNull();
    expect(profile?.threads_stitched).toBe(0);
    expect(profile?.kept_count).toBe(0);

    // Kept user row scrubbed by tombstone_self.
    const userRow = await scalar(owner().sql<{ email: string; name: string | null }[]>`
      select email, name from "user" where id = ${w.userId}`);
    expect(userRow?.email).toBe(`deleted-${w.userId}@deleted.invalid`);
    expect(userRow?.name).toBeNull();

    // Post-commit invalidation: named-stitch threads + writer (last call;
    // earlier entries are W's own publish invalidations during setup).
    expect(w.spies.invalidatedThreads.at(-1)).toEqual([otherThread.id]);
    expect(w.spies.invalidatedWriters).toEqual([w.penName]);

    // Same email may re-register as a new user; old skeleton still rejects.
    const newUserId = `u-${randomUUID()}`;
    await owner().sql`
      insert into "user" (id, name, email)
      values (${newUserId}, ${"New"}, ${w.email})`;
    await expect(owner().sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, timezone, status, age_attested_at)
      values (${newUserId}, ${w.penName}, ${penNameSkeleton(w.penName)}, 'UTC', 'active',
        ${truncIso()}::timestamptz)`,
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("legal hold aborts deletion before any write", async () => {
    const w = await seedWriter({ legalHold: true });
    await openSimple(w, "held writer opening words");
    await expect(deleteAccountCore(w.deps)).rejects.toMatchObject({ code: "not-allowed" });
    const profile = await scalar(owner().sql<{ status: string }[]>`
      select status from writer_profiles where user_id = ${w.userId}`);
    expect(profile?.status).toBe("active");
    const links = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from restricted.author_links where writer_id = ${w.userId}`);
    expect(links?.n).toBe(1);
    const sessions = await scalar(owner().sql<{ n: number }[]>`
      select count(*)::int as n from "session" where user_id = ${w.userId}`);
    expect(sessions?.n).toBe(1);
  });
});

describeDb("05 export (GET /api/me/export builder + route mapping)", () => {
  it("builds the exact export shape incl. anon stitches, spool, and marks", async () => {
    const w = await seedWriter();
    const other = await seedWriter();
    // Deleted counterparty for invitesReceived null resolution.
    const gone = await seedWriter();
    await owner().sql`
      update writer_profiles
      set status = 'deleted', pen_name = null, timezone = null,
          terms_version = null, age_attested_at = null
      where user_id = ${gone.userId}`;
    void gone;

    const mark1 = randomUUID();
    const mark2 = randomUUID();
    await owner().sql`
      insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
      values (${mark1}, ${w.userId}, 1, 10, 8, ${JSON.stringify([[0, 0, 5, 5]])}::jsonb, null),
             (${mark2}, ${w.userId}, 2, 12, 9, ${JSON.stringify([[1, 1, 2, 2]])}::jsonb,
              ${truncIso()}::timestamptz)`;
    await owner().sql`
      update writer_profiles set current_hand_mark_id = ${mark1}
      where user_id = ${w.userId}`;

    const mine = await openSimple(w, "export named opening here");
    const anonThread = await openSimple(w, "export anon opening here", { signature: "anonymous" });
    await toggleKeepCore(mine.id, other.deps);
    await stitchSimple(other, mine.id, "other reply in mine");
    await toggleFollowCore(other.penName, w.deps);
    const otherStitch = await stitchSimple(w, mine.id, "w replies named here");
    await blockCore({ threadId: mine.id, hand: otherStitch.hand }, other.deps);
    // W blocks a hand too (for blocks export): block other's hand in mine? other is mine...
    const third = await seedWriter();
    const thirdStitch = await stitchSimple(third, mine.id, "third joins the thread");
    await blockCore({ threadId: mine.id, hand: thirdStitch.hand }, w.deps);
    await inviteCore({ threadId: mine.id, penName: third.penName }, w.deps);
    await owner().sql`
      insert into invites (thread_id, inviter_id, invitee_id, created_at)
      values (${mine.id}, ${gone.userId}, ${w.userId}, ${truncIso()}::timestamptz)`;

    const data = await buildMyExport(w.deps);
    expect(Object.keys(data).sort()).toEqual(
      ["blocks", "email", "follows", "handMarks", "invitesReceived", "invitesSent",
        "keeps", "notifications", "profile", "spool", "stitches"].sort(),
    );
    expect(Object.keys(data.profile).sort()).toEqual(
      ["ageAttestedAt", "createdAt", "currentHandMarkId", "lastSignature", "penName",
        "readLanguages", "status", "termsVersion", "timezone"].sort(),
    );
    expect(data.email).toBe(w.email);
    expect(data.profile.penName).toBe(w.penName);
    expect(data.profile.timezone).toBe("UTC");
    expect(data.profile.currentHandMarkId).toBe(mark1);
    const texts = data.stitches.map((s) => s.text);
    expect(texts).toContain("export named opening here");
    expect(texts).toContain("export anon opening here");
    expect(texts).toContain("w replies named here");
    expect(data.stitches.find((s) => s.text === "export anon opening here")?.signature).toBe("anonymous");
    expect(data.spool.length).toBeGreaterThan(0);
    expect(data.spool[0]).toMatchObject({ unit: "word" });
    expect(data.handMarks).toHaveLength(2);
    expect(data.handMarks[0]).toMatchObject({ id: mark1, version: 1 });
    expect(data.handMarks[1]?.deletedAt).not.toBeNull();
    expect(data.follows).toEqual([other.penName]);
    expect(data.blocks).toEqual([{ threadId: mine.id, handId: thirdStitch.hand }]);
    expect(data.invitesSent).toHaveLength(1);
    expect(data.invitesSent[0]?.inviteePenName).toBe(third.penName);
    expect(data.invitesReceived).toHaveLength(1);
    expect(data.invitesReceived[0]?.inviterPenName).toBeNull();
    expect(data.keeps).toEqual([]);
    expect(data.notifications.length).toBeGreaterThan(0);
    expect(anonThread.id).not.toBe(mine.id);
  });

  it("route answers 200 + no-store, 401 signed-out, and 403 stale-auth", async () => {
    const w = await seedWriter();
    await openSimple(w, "route export opening words");
    recentAuthStub.current = { userId: w.userId, sessionTokenHash: w.sessionHash };
    const ok = await exportGet(new Request("http://test/api/me/export"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
    const body = (await ok.json()) as { email: string; stitches: unknown[] };
    expect(body.email).toBe(w.email);
    expect(body.stitches).toHaveLength(1);

    recentAuthStub.current = new StitchedError("signed-out");
    const signedOut = await exportGet(new Request("http://test/api/me/export"));
    expect(signedOut.status).toBe(401);
    expect(await signedOut.json()).toEqual({ code: "signed-out" });

    recentAuthStub.current = new StitchedError("not-allowed");
    const stale = await exportGet(new Request("http://test/api/me/export"));
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ code: "not-allowed" });
    recentAuthStub.current = null;
  });
});

// --- plan 19 strands: parent links, collision, split limits, knots ---

async function stitchAt(
  writer: SeededWriter,
  threadId: string,
  text: string,
  opts: {
    afterStitchId?: string | null;
    startStrand?: boolean;
    signature?: "named" | "anonymous";
    mutationId?: string;
  } = {},
) {
  return addStitchCore(
    {
      threadId,
      text,
      signature: opts.signature ?? "named",
      clientMutationId: opts.mutationId ?? mid(),
      afterStitchId: opts.afterStitchId,
      startStrand: opts.startStrand,
    },
    writer.deps,
  );
}

async function errorOf(run: Promise<unknown>): Promise<StitchedError> {
  const err = (await run.catch((e: unknown) => e)) as StitchedError;
  expect(err).toBeInstanceOf(StitchedError);
  return err;
}

describeDb("19 strands publish verdicts", () => {
  it("records parent links and continues the default strand's end when omitted", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const d = await seedWriter();
    const thread = await openSimple(a, "opening words for strands");
    const opening = thread.stitches[0];
    expect(opening?.parentStitchId).toBeNull();
    expect(thread.strands).toEqual([
      { endStitchId: opening?.id, length: 1, knotted: false },
    ]);
    const s2 = await stitchAt(b, thread.id, "second words follow", {
      afterStitchId: opening?.id,
    });
    expect(s2.parentStitchId).toBe(opening?.id);
    const split = await stitchAt(c, thread.id, "a divergent continuation", {
      afterStitchId: opening?.id,
      startStrand: true,
    });
    expect(split.parentStitchId).toBe(opening?.id);
    // Omitted afterStitchId continues the most recent end (split).
    const tail = await stitchAt(d, thread.id, "after the newest end");
    expect(tail.parentStitchId).toBe(split.id);
  });

  it("thread-moved carries only descendants, spends nothing, and the same-key retry publishes", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const c = await seedWriter();
    const thread = await openSimple(a, "the opening everyone read");
    const opening = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "landed while c wrote", {
      afterStitchId: opening?.id,
    });
    const mutationId = mid();
    const err = await errorOf(
      stitchAt(c, thread.id, "words written against the opening", {
        afterStitchId: opening?.id,
        mutationId,
      }),
    );
    expect(err.code).toBe("thread-moved");
    expect(err.newStitches?.map((s) => s.id)).toEqual([s2.id]);
    expect(err.newStitches?.[0]?.penName).toBe(b.penName);
    expect(err.newStitches?.[0]?.parentStitchId).toBe(opening?.id);
    const spool = await scalar(
      owner().sql<{ units_used: number }[]>`
        select units_used from daily_spool where user_id = ${c.userId}`,
    );
    expect(spool?.units_used ?? 0).toBe(0);
    const count = await scalar(
      owner().sql<{ n: number }[]>`
        select count(*)::int as n from stitches where thread_id = ${thread.id}`,
    );
    expect(count?.n).toBe(2);
    // The resolved retry with the same key publishes after theirs.
    const retried = await stitchAt(c, thread.id, "words written against the opening", {
      afterStitchId: s2.id,
      mutationId,
    });
    expect(retried.parentStitchId).toBe(s2.id);
  });

  it("enforces continuation-limit then strand-limit in publish order", async () => {
    const [a, b, c, d, e, f, g, h] = await Promise.all(
      Array.from({ length: 8 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "trunk opening words");
    const s1 = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "trunk second stitch", { afterStitchId: s1?.id });
    const s3 = await stitchAt(c, thread.id, "trunk third stitch", { afterStitchId: s2.id });
    await stitchAt(d, thread.id, "trunk fourth stitch", { afterStitchId: s3.id });
    // Second strand from s1, third strand from s2.
    await stitchAt(e, thread.id, "second strand opens", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    await stitchAt(f, thread.id, "third strand opens", {
      afterStitchId: s2.id,
      startStrand: true,
    });
    // s3 has one continuation, but the thread already has 3 strands.
    const strandErr = await errorOf(
      stitchAt(g, thread.id, "a fourth strand tries", {
        afterStitchId: s3.id,
        startStrand: true,
      }),
    );
    expect(strandErr.code).toBe("strand-limit");
    // s1 already continues two ways: the continuation cap verdicts first.
    const contErr = await errorOf(
      stitchAt(h, thread.id, "a third continuation tries", {
        afterStitchId: s1?.id,
        startStrand: true,
      }),
    );
    expect(contErr.code).toBe("continuation-limit");
  });

  it("word room along the path refuses as thread-full, the simulator's verdict", async () => {
    // Parity (integration round): the ST0 contract and the sim answer
    // `thread-full` when a publish would push its path past 500 words;
    // the server's older `too-long` diverged. Unreachable through the
    // cores (8 stitches x 50 words < 500), so the path is seeded as
    // stored rows: 7 stitches x 70 words = 490 along one strand.
    const writer = await seedWriter();
    const threadId = randomUUID();
    // Old timestamps keep the seeded path out of the golden-parity
    // open-candidate set (ST4's date-based fixture isolation).
    await owner().sql`
      insert into threads
        (id, form, title, lang, seed_word, opener_hand_id, created_at, last_stitch_at)
      values (${threadId}, 'fragment', null, 'en', null, ${randomUUID()},
        ${"2020-01-01T00:00:00.000Z"}::timestamptz, ${"2020-01-01T00:00:00.000Z"}::timestamptz)`;
    const words70 = Array.from({ length: 70 }, () => "seeded").join(" ");
    let parent: string | null = null;
    for (let seq = 1; seq <= 7; seq += 1) {
      const stitchId = randomUUID();
      await owner().sql`
        insert into stitches
          (id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, text, word_count, grapheme_count, count_unit,
           created_at)
        values (${stitchId}, ${threadId}, ${randomUUID()}, ${parent}, ${seq},
          'anonymous', null, ${words70}, 70, ${[...words70].length}, 'word',
          ${"2020-01-01T00:00:00.000Z"}::timestamptz)`;
      parent = stitchId;
    }
    const fifty = Array.from({ length: 50 }, () => "more").join(" ");
    const err = await errorOf(
      stitchAt(writer, threadId, fifty, { afterStitchId: parent }),
    );
    expect(err.code).toBe("thread-full");
  });

  it("knots a capped strand and the thread with it when it is the only strand", async () => {
    const writers = await Promise.all(Array.from({ length: 4 }, () => seedWriter()));
    const thread = await openSimple(writers[0] as SeededWriter, "capped opening words");
    let parent = thread.stitches[0]?.id ?? "";
    let last = thread.stitches[0];
    const sequence = [1, 2, 3, 0, 1, 2, 3];
    let n = 1;
    for (const wi of sequence) {
      n += 1;
      last = await stitchAt(writers[wi] as SeededWriter, thread.id, `cap chain stitch ${n}`, {
        afterStitchId: parent,
      });
      parent = last.id;
    }
    const knotRow = await scalar(
      owner().sql<{ end_stitch_id: string }[]>`
        select end_stitch_id from strand_knots
        where thread_id = ${thread.id} and end_stitch_id = ${last?.id}`,
    );
    expect(knotRow?.end_stitch_id).toBe(last?.id);
    const row = await scalar(
      owner().sql<{ knotted_at: string | null }[]>`
        select knotted_at from threads where id = ${thread.id}`,
    );
    expect(row?.knotted_at).not.toBeNull();
    const extra = await seedWriter();
    const err = await errorOf(
      stitchAt(extra, thread.id, "one stitch too many here", { afterStitchId: parent }),
    );
    expect(err.code).toBe("knotted");
  });

  it("knots strands one at a time; the thread knots and notifies only at the last", async () => {
    const [a, b, c, d, e] = await Promise.all(
      Array.from({ length: 5 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "two strand opening");
    const s1 = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "shared trunk second", { afterStitchId: s1?.id });
    const s3 = await stitchAt(c, thread.id, "first strand third", { afterStitchId: s2.id });
    const s4 = await stitchAt(d, thread.id, "first strand fourth", { afterStitchId: s3.id });
    const s5 = await stitchAt(e, thread.id, "second strand diverges", {
      afterStitchId: s2.id,
      startStrand: true,
    });
    // Non-opener cannot knot; a non-end cannot be named.
    expect((await errorOf(knotCore(thread.id, b.deps, s4.id))).code).toBe("not-allowed");
    expect((await errorOf(knotCore(thread.id, a.deps, s2.id))).code).toBe("not-allowed");
    await knotCore(thread.id, a.deps, s4.id);
    let row = await scalar(
      owner().sql<{ knotted_at: string | null }[]>`
        select knotted_at from threads where id = ${thread.id}`,
    );
    expect(row?.knotted_at).toBeNull();
    const knottedRows = await scalar(
      owner().sql<{ n: number }[]>`
        select count(*)::int as n from notifications
        where thread_id = ${thread.id} and kind = 'knotted'`,
    );
    expect(knottedRows?.n).toBe(0);
    // Already knotted strand refuses again.
    expect((await errorOf(knotCore(thread.id, a.deps, s4.id))).code).toBe("not-allowed");
    // A split from the shared trunk still publishes (new strand).
    const f = await seedWriter();
    const s6 = await stitchAt(f, thread.id, "third strand off the trunk", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    expect(s6.parentStitchId).toBe(s1?.id);
    // Last open strands knot the thread (default end = newest).
    await knotCore(thread.id, a.deps, s5.id);
    row = await scalar(
      owner().sql<{ knotted_at: string | null }[]>`
        select knotted_at from threads where id = ${thread.id}`,
    );
    expect(row?.knotted_at).toBeNull();
    const g = await seedWriter();
    await stitchAt(g, thread.id, "third strand lengthens", { afterStitchId: s6.id });
    await knotCore(thread.id, a.deps);
    row = await scalar(
      owner().sql<{ knotted_at: string | null }[]>`
        select knotted_at from threads where id = ${thread.id}`,
    );
    expect(row?.knotted_at).not.toBeNull();
    const afterKnot = await scalar(
      owner().sql<{ n: number }[]>`
        select count(*)::int as n from notifications
        where thread_id = ${thread.id} and kind = 'knotted'`,
    );
    expect(afterKnot?.n).toBeGreaterThan(0);
  });

  it("refuses a knot below three stitches on the path", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "short thread for knots");
    const s2 = await stitchAt(b, thread.id, "only the second stitch", {
      afterStitchId: thread.stitches[0]?.id,
    });
    expect((await errorOf(knotCore(thread.id, a.deps, s2.id))).code).toBe("not-allowed");
    expect((await errorOf(knotCore(thread.id, a.deps))).code).toBe("not-allowed");
  });

  it("verdicts signature lock before collision, twice-in-row along the path", async () => {
    const a = await seedWriter();
    const b = await seedWriter();
    const thread = await openSimple(a, "anonymous opening words", {
      signature: "anonymous",
    });
    const s1 = thread.stitches[0];
    await stitchAt(b, thread.id, "named reply lands", { afterStitchId: s1?.id });
    // Signature lock (D-52 order) precedes the collision verdict.
    const sigErr = await errorOf(
      stitchAt(a, thread.id, "signed attempt at the opening", {
        afterStitchId: s1?.id,
      }),
    );
    expect(sigErr.code).toBe("not-allowed");
    // Continuing my own stitch refuses twice-in-row even though the
    // newest stitch by seq is b's, not mine (path rule).
    const twiceErr = await errorOf(
      stitchAt(a, thread.id, "anonymous continuation of mine", {
        afterStitchId: s1?.id,
        startStrand: true,
        signature: "anonymous",
      }),
    );
    expect(twiceErr.code).toBe("twice-in-row");
  });

  it("refuses a forged afterStitchId naming another thread's stitch", async () => {
    const a = await seedWriter();
    const x = await seedWriter();
    const b = await seedWriter();
    const mine = await openSimple(a, "my own opening words");
    const other = await openSimple(x, "their opening words");
    const forged = await errorOf(
      stitchAt(b, mine.id, "continuing a foreign stitch", {
        afterStitchId: other.stitches[0]?.id,
      }),
    );
    expect(forged.code).toBe("not-found");
    const random = await errorOf(
      stitchAt(b, mine.id, "continuing a missing stitch", {
        afterStitchId: randomUUID(),
      }),
    );
    expect(random.code).toBe("not-found");
    const count = await scalar(
      owner().sql<{ n: number }[]>`
        select count(*)::int as n from stitches where thread_id = ${mine.id}`,
    );
    expect(count?.n).toBe(1);
  });

  it("fans out only along the new stitch's path (rules section 7)", async () => {
    const [a, b, c, d] = await Promise.all(
      Array.from({ length: 4 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "fanout opening line here");
    const s1 = thread.stitches[0];
    await stitchAt(b, thread.id, "first strand reply here", {
      afterStitchId: s1?.id,
    });
    const s3 = await stitchAt(c, thread.id, "divergent strand opens here", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    const s4 = await stitchAt(d, thread.id, "deep in the divergent strand", {
      afterStitchId: s3.id,
    });
    const recipientsOf = async (stitchId: string): Promise<string[]> => {
      const rows = (await owner().sql<{ recipient_id: string }[]>`
        select recipient_id from notifications
        where thread_id = ${thread.id} and kind = 'stitched'
          and stitch_id = ${stitchId} order by recipient_id`) as unknown as {
        recipient_id: string;
      }[];
      return rows.map((r) => r.recipient_id).sort();
    };
    // s3's path is a+c: b (sibling strand) is not notified.
    expect(await recipientsOf(s3.id)).toEqual([a.userId]);
    // s4's path is a+c+d: a and c only.
    expect(await recipientsOf(s4.id)).toEqual([a.userId, c.userId].sort());
  });

  it("serializes concurrent splits: exactly one wins the last strand slot", async () => {
    const [a, b, c, d, e, f, g] = await Promise.all(
      Array.from({ length: 7 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "race opening words here");
    const s1 = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "race second stitch", { afterStitchId: s1?.id });
    const s3 = await stitchAt(c, thread.id, "race third stitch", { afterStitchId: s2.id });
    await stitchAt(d, thread.id, "race fourth stitch", { afterStitchId: s3.id });
    await stitchAt(e, thread.id, "race second strand opens", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    const settled = await Promise.allSettled([
      stitchAt(f, thread.id, "concurrent split one", {
        afterStitchId: s2.id,
        startStrand: true,
      }),
      stitchAt(g, thread.id, "concurrent split two", {
        afterStitchId: s3.id,
        startStrand: true,
      }),
    ]);
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "strand-limit",
    });
  });

  it("serializes concurrent continuations: exactly one wins the second slot", async () => {
    const [a, b, f, g] = await Promise.all(
      Array.from({ length: 4 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "continuation race opening");
    const s1 = thread.stitches[0];
    await stitchAt(b, thread.id, "first continuation lands", { afterStitchId: s1?.id });
    const settled = await Promise.allSettled([
      stitchAt(f, thread.id, "competing continuation one", {
        afterStitchId: s1?.id,
        startStrand: true,
      }),
      stitchAt(g, thread.id, "competing continuation two", {
        afterStitchId: s1?.id,
        startStrand: true,
      }),
    ]);
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "continuation-limit",
    });
  });
});
