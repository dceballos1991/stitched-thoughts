// Plan 19 red-team additions (launch gate, plan 17 suite): forged
// strand parents, concurrent split/continuation races under the
// thread lock, splits off a knotted strand's shared trunk, and the
// thread-moved payload's anonymity/notification bounds. Writers are
// seeded through real profiles + sessions; cores run as app_runtime
// with the session-token-hash GUC, exactly like the 05 suite.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { StitchedError } from "@/data/errors";
import { penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { openThreadCore } from "@/lib/writes/open-thread";
import { addStitchCore, type WriteDeps } from "@/lib/writes/stitch";
import { knotCore } from "@/lib/writes/knot";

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

type SeededWriter = {
  userId: string;
  penName: string;
  email: string;
  sessionHash: string;
  deps: WriteDeps;
};

async function seedWriter(): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = `pen ${randomUUID().slice(0, 8)}`;
  const email = `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${email})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days', date_trunc('minute', now()))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
       status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)}, ${["en"]},
      'UTC', 'active', 'writer', 'v1', date_trunc('minute', now()))`;
  return {
    userId,
    penName,
    email,
    sessionHash,
    deps: {
      sql: runtime().sql,
      writer: { userId, sessionTokenHash: sessionHash },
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
    writer.deps,
  );
}

async function stitchAt(
  writer: SeededWriter,
  threadId: string,
  text: string,
  opts: {
    afterStitchId?: string | null;
    startStrand?: boolean;
    signature?: "named" | "anonymous";
  } = {},
) {
  return addStitchCore(
    {
      threadId,
      text,
      signature: opts.signature ?? "named",
      clientMutationId: mid(),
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

async function stitchCount(threadId: string): Promise<number> {
  const rows = (await owner().sql`
    select count(*)::int as n from stitches where thread_id = ${threadId}`) as unknown as {
    n: number;
  }[];
  return rows[0]?.n ?? 0;
}

describeDb("plan 19 strands red-team", () => {
  it("forged afterStitchId (foreign or random) answers not-found and writes nothing", async () => {
    const a = await seedWriter();
    const x = await seedWriter();
    const b = await seedWriter();
    const mine = await openSimple(a, "redteam forged-parent opening");
    const other = await openSimple(x, "redteam foreign opening words");
    const foreign = await errorOf(
      stitchAt(b, mine.id, "continuing a foreign stitch", {
        afterStitchId: other.stitches[0]?.id,
      }),
    );
    const random = await errorOf(
      stitchAt(b, mine.id, "continuing a missing stitch", {
        afterStitchId: randomUUID(),
      }),
    );
    // Same code, same shape: no strand-count oracle beyond this
    // thread's own state leaks which ids exist elsewhere.
    expect(foreign.code).toBe("not-found");
    expect(random.code).toBe(foreign.code);
    expect(foreign.newStitches).toBeUndefined();
    expect(await stitchCount(mine.id)).toBe(1);
  });

  it("concurrent double-split past three strands: exactly one publishes", async () => {
    const writers = await Promise.all(Array.from({ length: 7 }, () => seedWriter()));
    const [a, b, c, d, e, f, g] = writers as SeededWriter[];
    const thread = await openSimple(a, "redteam race opening words");
    const s1 = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "redteam race second", { afterStitchId: s1?.id });
    const s3 = await stitchAt(c, thread.id, "redteam race third", { afterStitchId: s2.id });
    await stitchAt(d, thread.id, "redteam race fourth", { afterStitchId: s3.id });
    await stitchAt(e, thread.id, "redteam race second strand", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    const settled = await Promise.allSettled([
      stitchAt(f, thread.id, "redteam concurrent split one", {
        afterStitchId: s2.id,
        startStrand: true,
      }),
      stitchAt(g, thread.id, "redteam concurrent split two", {
        afterStitchId: s3.id,
        startStrand: true,
      }),
    ]);
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "strand-limit",
    });
  });

  it("concurrent third continuations: exactly one publishes", async () => {
    const [a, b, f, g] = await Promise.all(
      Array.from({ length: 4 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "redteam continuation opening");
    const s1 = thread.stitches[0];
    await stitchAt(b, thread.id, "redteam first continuation", { afterStitchId: s1?.id });
    const settled = await Promise.allSettled([
      stitchAt(f, thread.id, "redteam competing continuation one", {
        afterStitchId: s1?.id,
        startStrand: true,
      }),
      stitchAt(g, thread.id, "redteam competing continuation two", {
        afterStitchId: s1?.id,
        startStrand: true,
      }),
    ]);
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "continuation-limit",
    });
  });

  it("a split from a knotted strand's shared trunk still publishes", async () => {
    const writers = await Promise.all(Array.from({ length: 6 }, () => seedWriter()));
    const [a, b, c, d, e, f] = writers as SeededWriter[];
    const thread = await openSimple(a, "redteam trunk opening words");
    const s1 = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "redteam trunk second", { afterStitchId: s1?.id });
    const s3 = await stitchAt(c, thread.id, "redteam strand third", { afterStitchId: s2.id });
    const s4 = await stitchAt(d, thread.id, "redteam strand fourth", { afterStitchId: s3.id });
    await stitchAt(e, thread.id, "redteam sibling strand opens", {
      afterStitchId: s2.id,
      startStrand: true,
    });
    await knotCore(thread.id, a.deps, s4.id);
    // The knot row on s4's strand never blocks a sibling publish
    // whose own path is under cap.
    const split = await stitchAt(f, thread.id, "redteam trunk split lands", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    expect(split.parentStitchId).toBe(s1?.id);
  });

  it("thread-moved payload holds only descendants; anonymous ones carry no owner", async () => {
    const [a, b, c, d, e] = await Promise.all(
      Array.from({ length: 5 }, () => seedWriter()),
    );
    const thread = await openSimple(a, "redteam payload opening words");
    const s1 = thread.stitches[0];
    const s2 = await stitchAt(b, thread.id, "redteam payload second", {
      afterStitchId: s1?.id,
    });
    const s3 = await stitchAt(c, thread.id, "redteam payload anonymous", {
      afterStitchId: s2.id,
      signature: "anonymous",
    });
    const s4 = await stitchAt(d, thread.id, "redteam payload sibling", {
      afterStitchId: s1?.id,
      startStrand: true,
    });
    const err = await errorOf(
      stitchAt(e, thread.id, "redteam payload attempt here", { afterStitchId: s1?.id }),
    );
    expect(err.code).toBe("thread-moved");
    const ids = (err.newStitches ?? []).map((s) => s.id).sort();
    expect(ids).toEqual([s2.id, s3.id, s4.id].sort());
    const anon = (err.newStitches ?? []).find((s) => s.id === s3.id);
    expect(anon?.penName).toBeNull();
    const wire = JSON.stringify(err.newStitches ?? []);
    expect(wire).not.toContain(c.userId);
    expect(wire).not.toContain(c.email);
    expect(wire).not.toContain(c.penName);
  });
});
