import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { truncateToMinute } from "@/lib/time";

// Plan 11 integration over local Postgres (test:db harness, port
// 54111): set/version/pin rows, the per-day cap, the retroactive
// clear, the clearMarkPins steward seam, pruning, and the anonymous
// CHECK. Writers sign in through plan 03's magic-link flow (fake
// mailer, stubbed Turnstile) so the real actions run. Wave-2b
// integration: the publish-pin assertions execute plan 05's real
// publish transaction (openThreadCore) instead of seeded pin rows;
// clear/prune tests still seed pins (other writers' marks).

process.env.BETTER_AUTH_SECRET ??=
  "test-better-auth-secret-with-32-plus-chars";
process.env.BETTER_AUTH_URL = "http://127.0.0.1:3211";
process.env.MAIL_TRANSPORT = "fake";
process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
process.env.EMAIL_HMAC_KEY = "test-email-hmac-key-with-32-plus-chars";

const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

type Core = typeof import("@/lib/auth/core");
type ClaimActions = typeof import("@/lib/auth/claim-action");
type HandmarkActions = typeof import("./actions");
type HandmarkService = typeof import("./service");
type FakeMailer = typeof import("@/lib/auth/fake-mailer");
type RequireWriter = typeof import("@/lib/auth/require-writer");

let core: Core;
let claimActions: ClaimActions;
let handmarkActions: HandmarkActions;
let handmarkService: HandmarkService;
let fakeMailer: FakeMailer;
let requireWriterModule: RequireWriter;
let runtimeSql: StitchedDbClient["sql"];
let ownerSql: StitchedDbClient["sql"];

let ipCounter = 0;
let penCounter = 0;

function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${(ipCounter % 200) + 1}`;
}

function freshPenName(): string {
  penCounter += 1;
  return `handpen${penCounter}x${randomUUID().slice(0, 4).replace(/-/g, "a")}`;
}

function requestHeaders(ip: string, cookiePair?: string): Headers {
  const headers = new Headers({
    "x-forwarded-for": ip,
    origin: "http://127.0.0.1:3211",
    host: "127.0.0.1:3211",
  });
  if (cookiePair) headers.set("cookie", cookiePair);
  return headers;
}

type SignedInWriter = {
  userId: string;
  penName: string;
  headers: Headers;
  sessionTokenHash: string;
};

async function signInAndClaim(): Promise<SignedInWriter> {
  const ip = freshIp();
  const email = `hm-${randomUUID().slice(0, 8)}@handmarks.test`;
  const before = fakeMailer.fakeOutbox.length;
  await core.auth.api.signInMagicLink({
    body: { email, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
    headers: requestHeaders(ip),
  });
  const message = fakeMailer.fakeOutbox
    .slice(before)
    .find((entry) => entry.kind === "magic-link");
  if (!message || message.kind !== "magic-link") {
    throw new Error("no magic link captured");
  }
  const token = new URL(message.url).searchParams.get("token");
  if (!token) throw new Error("no token in magic link");
  const verified = (await core.auth.api.magicLinkVerify({
    query: { token },
    headers: requestHeaders(ip),
    returnHeaders: true,
  } as never)) as unknown as {
    headers: Headers;
    response: { token: string; user: { id: string } };
  };
  const cookiePair = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .find((pair) => pair.startsWith("better-auth.session_token="));
  if (!cookiePair) throw new Error("no session cookie issued");
  const headers = requestHeaders(ip, cookiePair);
  const penName = freshPenName();
  await claimActions.claimPenName(
    {
      penName,
      timezone: "Europe/London",
      readLanguages: ["en"],
      acceptTerms: true,
      ageAttestation: true,
      turnstileToken: "test-token",
    },
    headers,
  );
  return {
    userId: verified.response.user.id,
    penName,
    headers,
    sessionTokenHash: verified.response.token,
  };
}

const VALID_MARK = {
  width: 200,
  height: 70,
  strokes: [[10, 10, 60, 10, 60, 30, 10, 30]],
};
const REDO_MARK = {
  width: 200,
  height: 70,
  strokes: [[5, 5, 90, 5, 90, 40, 5, 40]],
};

type MarkRow = {
  id: string;
  version: number;
  strokes: unknown;
  deleted_at: Date | string | null;
};

async function currentMark(writer: SignedInWriter): Promise<MarkRow | null> {
  const profiles = await runtimeSql`
    select current_hand_mark_id from writer_profiles
    where user_id = ${writer.userId}`;
  const currentId = profiles[0]?.current_hand_mark_id as string | null;
  if (!currentId) return null;
  const rows = await runtimeSql<MarkRow[]>`
    select id, version, strokes, deleted_at from hand_marks
    where id = ${currentId}`;
  return rows[0] ?? null;
}

async function markRow(id: string): Promise<MarkRow | null> {
  const rows = await runtimeSql<MarkRow[]>`
    select id, version, strokes, deleted_at from hand_marks where id = ${id}`;
  return rows[0] ?? null;
}

/** Seeds one thread whose opening stitch pins `markId` (the row plan 05 publish writes). */
async function seedPinnedThread(markId: string | null): Promise<string> {
  const threadId = randomUUID();
  const stitchId = randomUUID();
  const handId = randomUUID();
  const text = "some words here now";
  const counted = countForText(text);
  await ownerSql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, ${"fragment"}, ${null}, ${"en"}, ${null}, ${handId})`;
  await ownerSql`
    insert into stitches
      (id, thread_id, hand_id, seq, signature, display_pen_name,
       hand_mark_id, text, word_count, grapheme_count, count_unit, created_at)
    values (${stitchId}, ${threadId}, ${handId}, ${1}, ${"named"},
      ${"pin writer"}, ${markId}, ${text},
      ${counted.unit === "word" ? counted.units : 0},
      ${counted.graphemes}, ${counted.unit},
      ${truncateToMinute(new Date()).toISOString()})`;
  // stitch_count = 8 (wave-2b isolation, plan 07 pattern): real-now
  // last_stitch_at would otherwise head plan 06's golden candidates.
  await ownerSql`
    update threads set stitch_count = 8 where id = ${threadId}`;
  return threadId;
}

async function pinOf(threadId: string): Promise<string | null> {
  const rows = await runtimeSql<{ hand_mark_id: string | null }[]>`
    select hand_mark_id from stitches where thread_id = ${threadId} limit 1`;
  return rows[0]?.hand_mark_id ?? null;
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describeDb("plan 11 hand marks + share (integration)", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async () => ({
      status: 200,
      json: async () => ({ success: true }),
    }));
    core = await import("@/lib/auth/core");
    claimActions = await import("@/lib/auth/claim-action");
    handmarkActions = await import("./actions");
    handmarkService = await import("./service");
    fakeMailer = await import("@/lib/auth/fake-mailer");
    requireWriterModule = await import("@/lib/auth/require-writer");
    runtimeSql = core.authSql;
    const ownerUrl = process.env.DATABASE_MIGRATION_URL?.trim();
    if (!ownerUrl) throw new Error("DATABASE_MIGRATION_URL is required");
    ownerSql = createDbClient(ownerUrl).sql;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ownerSql?.end({ timeout: 2 }).catch(() => undefined);
    await runtimeSql?.end({ timeout: 2 }).catch(() => undefined);
  });

  it("set stores v1 with a random UUID id and repoints current; redo v2 leaves the v1 pin", async () => {
    const writer = await signInAndClaim();
    await handmarkActions.setHandMark(VALID_MARK, writer.headers);
    const v1 = await currentMark(writer);
    expect(v1).not.toBeNull();
    expect(v1?.version).toBe(1);
    expect(v1?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(v1?.id.toLowerCase()).not.toContain(writer.penName.toLowerCase());
    expect(v1?.id.toLowerCase()).not.toContain(
      writer.penName.toLowerCase().replace(/[^a-z0-9]+/g, ""),
    );
    expect(v1?.strokes).toEqual(VALID_MARK.strokes);
    expect(v1?.deleted_at).toBeNull();

    // Real plan-05 publish pins the current mark at publish time.
    const { openThreadCore } = await import("@/lib/writes/open-thread");
    const writeDeps = {
      sql: runtimeSql,
      writer: {
        userId: writer.userId,
        sessionTokenHash: writer.sessionTokenHash,
      },
    };
    const openNamed = (text: string) =>
      openThreadCore(
        {
          form: "fragment",
          title: null,
          text,
          signature: "named",
          useSeed: false,
          tags: [],
          clientMutationId: randomUUID(),
        },
        writeDeps,
      );
    const openedV1 = await openNamed("some words here now");
    const threadId = openedV1.id;
    // Shared-DB isolation (plan 07 pattern): keep published threads
    // out of plan 06's golden open-feed candidates while asserted.
    await ownerSql`update threads set stitch_count = 8 where id = ${threadId}`;
    expect(openedV1.stitches[0]?.handMark?.id).toBe(v1?.id);
    expect(await pinOf(threadId)).toBe(v1?.id);

    await handmarkActions.setHandMark(REDO_MARK, writer.headers);
    const v2 = await currentMark(writer);
    expect(v2?.version).toBe(2);
    expect(v2?.id).not.toBe(v1?.id);
    expect(await pinOf(threadId)).toBe(v1?.id);
    expect(await markRow(v1?.id ?? "")).not.toBeNull();

    // A fresh publish after the redo pins v2; the v1 pin is untouched.
    const openedV2 = await openNamed("other words for a second thread");
    await ownerSql`update threads set stitch_count = 8 where id = ${openedV2.id}`;
    expect(openedV2.stitches[0]?.handMark?.id).toBe(v2?.id);
    expect(await pinOf(openedV2.id)).toBe(v2?.id);

    // Published threads must not leak into the shared harness DB.
    for (const id of [threadId, openedV2.id]) {
      await ownerSql`delete from notifications where thread_id = ${id}`;
      await ownerSql`delete from read_markers where thread_id = ${id}`;
      await ownerSql`delete from restricted.author_links where stitch_id in (select id from stitches where thread_id = ${id})`;
      await ownerSql`delete from restricted.hand_links where thread_id = ${id}`;
      await ownerSql`delete from stitches where thread_id = ${id}`;
      await ownerSql`delete from threads where id = ${id}`;
    }
  });

  it("rejects an invalid mark through the action as invalid-hand-mark and stores nothing new", async () => {
    const writer = await signInAndClaim();
    await expectCode(
      handmarkActions.setHandMark({ ...VALID_MARK, width: 9 }, writer.headers),
      "invalid-hand-mark",
    );
    expect(await currentMark(writer)).toBeNull();
  });

  it("rejects set and clear while signed out", async () => {
    await expectCode(
      handmarkActions.setHandMark(VALID_MARK, requestHeaders(freshIp())),
      "signed-out",
    );
    await expectCode(
      handmarkActions.clearHandMark(requestHeaders(freshIp())),
      "signed-out",
    );
  });

  it("allows ten same-day sets and rate-limits the eleventh", async () => {
    const writer = await signInAndClaim();
    for (let i = 0; i < 10; i += 1) {
      await handmarkActions.setHandMark(VALID_MARK, writer.headers);
    }
    const tenth = await currentMark(writer);
    expect(tenth?.version).toBe(10);
    await expectCode(
      handmarkActions.setHandMark(VALID_MARK, writer.headers),
      "rate-limited",
    );
    expect((await currentMark(writer))?.id).toBe(tenth?.id);
    const rows = await runtimeSql<{ n: number }[]>`
      select count(*)::int as n from hand_marks where user_id = ${writer.userId}`;
    expect(rows[0]?.n).toBe(10);
  });

  it("writer clear nulls pins everywhere, tombstones current, hard-deletes unpinned versions, lists threads exactly", async () => {
    const writer = await signInAndClaim();
    await handmarkActions.setHandMark(VALID_MARK, writer.headers);
    const v1 = await currentMark(writer);
    const threadA = await seedPinnedThread(v1?.id ?? null);
    await handmarkActions.setHandMark(REDO_MARK, writer.headers);
    const v2 = await currentMark(writer);
    const threadB = await seedPinnedThread(v2?.id ?? null);
    await handmarkActions.setHandMark(VALID_MARK, writer.headers);
    const v3 = await currentMark(writer);

    // Service core in a GUC transaction: the exact invalidation list.
    const result = await runtimeSql.begin(async (tx) => {
      await requireWriterModule.setWriterGuc(tx, writer.sessionTokenHash);
      return handmarkService.clearHandMarkForWriter(tx, { userId: writer.userId });
    });
    expect(result.affectedThreadIds).toEqual([threadA, threadB].sort());
    expect(result.penName).toBe(writer.penName);
    expect(result.clearedMarkId).toBe(v3?.id);

    expect(await pinOf(threadA)).toBeNull();
    expect(await pinOf(threadB)).toBeNull();
    expect(await currentMark(writer)).toBeNull();
    const tombstone = await markRow(v3?.id ?? "");
    expect(tombstone).not.toBeNull();
    expect(tombstone?.strokes).toBeNull();
    expect(tombstone?.deleted_at).not.toBeNull();
    expect(await markRow(v1?.id ?? "")).toBeNull();
    expect(await markRow(v2?.id ?? "")).toBeNull();
  });

  it("clearHandMark action and setHandMark(null) both clear retroactively", async () => {
    const byAction = await signInAndClaim();
    await handmarkActions.setHandMark(VALID_MARK, byAction.headers);
    const pinned = await currentMark(byAction);
    const threadA = await seedPinnedThread(pinned?.id ?? null);
    await handmarkActions.clearHandMark(byAction.headers);
    expect(await pinOf(threadA)).toBeNull();
    expect(await currentMark(byAction)).toBeNull();
    expect((await markRow(pinned?.id ?? ""))?.strokes).toBeNull();

    const byNull = await signInAndClaim();
    await handmarkActions.setHandMark(VALID_MARK, byNull.headers);
    const pinned2 = await currentMark(byNull);
    const threadB = await seedPinnedThread(pinned2?.id ?? null);
    await handmarkActions.setHandMark(null, byNull.headers);
    expect(await pinOf(threadB)).toBeNull();
    expect(await currentMark(byNull)).toBeNull();
  });

  it("clearMarkPins directly nulls pins and returns the exact thread list (steward seam)", async () => {
    const writer = await signInAndClaim();
    await handmarkActions.setHandMark(VALID_MARK, writer.headers);
    const mark = await currentMark(writer);
    const threadA = await seedPinnedThread(mark?.id ?? null);
    const threadB = await seedPinnedThread(mark?.id ?? null);
    const other = await signInAndClaim();
    await handmarkActions.setHandMark(REDO_MARK, other.headers);
    const otherMark = await currentMark(other);
    const threadC = await seedPinnedThread(otherMark?.id ?? null);

    const affected = await handmarkService.clearMarkPins(mark?.id ?? "");
    expect(affected).toEqual([threadA, threadB].sort());
    expect(await pinOf(threadA)).toBeNull();
    expect(await pinOf(threadB)).toBeNull();
    expect(await pinOf(threadC)).toBe(otherMark?.id);

    // Transaction form returns the same list shape for a second mark.
    const inTx = await runtimeSql.begin(async (tx) =>
      handmarkService.clearMarkPins(otherMark?.id ?? "", tx),
    );
    expect(inTx).toEqual([threadC]);
    expect(await pinOf(threadC)).toBeNull();
  });

  it("prune deletes a 31-day unpinned non-current version and keeps pinned, current, boundary, and recent rows", async () => {
    const userId = `u-${randomUUID()}`;
    const dayMs = 24 * 60 * 60 * 1000;
    const now = truncateToMinute(new Date());
    const old31 = new Date(now.getTime() - 31 * dayMs).toISOString();
    const old30 = new Date(now.getTime() - 30 * dayMs).toISOString();
    const stamps = { old: old31, boundary: old30, recent: now.toISOString() };
    await ownerSql`
      insert into "user" (id, name, email)
      values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
    const prunePen = `prune writer ${randomUUID().slice(0, 6)}`;
    await ownerSql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
         status, role, terms_version, age_attested_at)
      values (${userId}, ${prunePen}, ${penNameSkeleton(prunePen)},
        ${["en"]}, ${"UTC"}, ${"active"}, ${"writer"}, ${"v1"},
        ${truncateToMinute(new Date()).toISOString()}::timestamptz)`;
    const insertMark = async (
      version: number,
      createdAt: string,
    ): Promise<string> => {
      const id = randomUUID();
      await ownerSql`
        insert into hand_marks (id, user_id, version, width, height, strokes, created_at, updated_at)
        values (${id}, ${userId}, ${version}, ${200}, ${70},
          ${JSON.stringify(VALID_MARK.strokes)}::jsonb,
          ${createdAt}::timestamptz, ${createdAt}::timestamptz)`;
      return id;
    };
    const plainOld = await insertMark(1, stamps.old);
    const pinnedOld = await insertMark(2, stamps.old);
    const boundaryOld = await insertMark(3, stamps.boundary);
    const recent = await insertMark(4, stamps.recent);
    const currentOld = await insertMark(5, stamps.old);
    await ownerSql`
      update writer_profiles set current_hand_mark_id = ${currentOld}
      where user_id = ${userId}`;
    await seedPinnedThread(pinnedOld);

    const deleted = await handmarkService.pruneHandMarkVersions(runtimeSql);
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await markRow(plainOld)).toBeNull();
    expect(await markRow(pinnedOld)).not.toBeNull();
    expect(await markRow(boundaryOld)).not.toBeNull();
    expect(await markRow(recent)).not.toBeNull();
    expect(await markRow(currentOld)).not.toBeNull();
  });

  it("an anonymous stitch with a mark is rejected by the D-05 CHECK", async () => {
    const writer = await signInAndClaim();
    await handmarkActions.setHandMark(VALID_MARK, writer.headers);
    const mark = await currentMark(writer);
    const threadId = randomUUID();
    const handId = randomUUID();
    await ownerSql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id)
      values (${threadId}, ${"fragment"}, ${null}, ${"en"}, ${null}, ${handId})`;
    const attempt = runtimeSql`
      insert into stitches
        (id, thread_id, hand_id, seq, signature, display_pen_name,
         hand_mark_id, text, word_count, grapheme_count, count_unit, created_at)
      values (${randomUUID()}, ${threadId}, ${handId}, ${1}, ${"anonymous"},
        ${null}, ${mark?.id ?? null}, ${"some words here now"},
        ${4}, ${19}, ${"word"},
        ${truncateToMinute(new Date()).toISOString()})`;
    await expect(attempt).rejects.toMatchObject({ code: "23514" });
  });
});
