import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import type { Viewer } from "@/lib/reads/serialize";
import { signedOutViewer } from "@/lib/reads/serialize";
import { search, type SearchDeps } from "./search";
import { suggestTags } from "./suggest-tags";

// Plan 07 integration suite (local Postgres via the plan 01 harness):
// typo/CJK recall, #/@ scoping, language and block filtering before
// scoring, current-minute withholding, the P1 payload shape (exact
// key sets + recursive anonymity scan), suggestTags scoping, and the
// 2k-thread budget/perf fixture. Seeds are written as the owner;
// search runs as app_runtime (harness DATABASE_URL). Every test uses
// run-unique words so suites sharing one database never collide.
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return (
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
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
/** A "now" safely after the June fixture stitches (bucket closed). */
const LATER = new Date("2026-06-20T12:00:00.000Z");
function deps(now: Date = LATER): SearchDeps {
  return { sql: runtime().sql, now };
}

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

/** Run-unique lowercase token fragment (letters+digits, one word). */
function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}

type SeededWriter = { userId: string; penName: string; viewer: Viewer };

async function seedWriter(opts: {
  penName: string;
  readLanguages?: string[];
}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days', date_trunc('minute', now()))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${opts.penName}, ${penNameSkeleton(opts.penName)},
      ${opts.readLanguages ?? ["en"]}, null, 'UTC', 'active', 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId,
    penName: opts.penName,
    viewer: {
      kind: "signed-in",
      userId,
      sessionTokenHash: sessionHash,
      penName: opts.penName,
      claimed: true,
      readLanguages: opts.readLanguages ?? ["en"],
    },
  };
}

async function seedHandMark(userId: string): Promise<string> {
  const sql = owner().sql;
  const id = randomUUID();
  await sql`
    insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
    values (${id}, ${userId},
      (select coalesce(max(version), 0) + 1 from hand_marks where user_id = ${userId}),
      10, 10,
      ${JSON.stringify([[0, 0, 10, 0, 10, 10, 0, 10]])}::jsonb, null)`;
  return id;
}

type StitchSeed = {
  handKey: string;
  signature: "named" | "anonymous";
  penName?: string | null;
  text: string;
  createdAt: string;
  handMarkId?: string | null;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  title?: string | null;
  lang?: string;
  tags?: string[];
  stitches: StitchSeed[];
  hiddenAt?: string | null;
  rankBand?: number;
}): Promise<{ threadId: string; stitchIds: string[]; hands: Map<string, string> }> {
  const sql = owner().sql;
  const threadId = randomUUID();
  const hands = new Map<string, string>();
  for (const stitch of opts.stitches) {
    if (!hands.has(stitch.handKey)) hands.set(stitch.handKey, randomUUID());
  }
  const openerHand = hands.get(opts.stitches[0]?.handKey ?? "opener") ?? randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, ${"fragment"}, ${opts.title ?? null},
      ${opts.lang ?? "en"}, null, ${openerHand})`;
  for (const [index, tag] of (opts.tags ?? []).entries()) {
    await sql`insert into tags (name) values (${tag}) on conflict do nothing`;
    await sql`
      insert into thread_tags (thread_id, tag_id, position)
      values (${threadId}, ${tag}, ${index})`;
  }
  const stitchIds: string[] = [];
  let wordTotal = 0;
  let charTotal = 0;
  let lastAt = opts.stitches[0]?.createdAt ?? "2026-06-09T09:00:00.000Z";
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") wordTotal += counted.units;
    else charTotal += counted.units;
    if (new Date(stitch.createdAt).getTime() > new Date(lastAt).getTime()) {
      lastAt = stitch.createdAt;
    }
    const stitchId = randomUUID();
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${hands.get(stitch.handKey) ?? openerHand},
        ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1},
        ${stitch.signature},
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null},
        ${stitch.signature === "named" ? (stitch.handMarkId ?? null) : null},
        ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
  }
  // last_stitch_at past plan 06's golden LATER (2026-06-20) keeps
  // these seeds out of the golden open-feed candidates (plan 19:
  // per-strand fullness replaced the stitch_count = 8 fake-full
  // exclusion; knotting them would instead pollute the knotted
  // walk). Search reads them regardless.
  await sql`
    update threads set stitch_count = 8,
      word_count = ${wordTotal}, char_count = ${charTotal},
      last_stitch_at = greatest(${lastAt}::timestamptz, '2026-06-21T09:00:00Z'::timestamptz),
      hidden_at = ${opts.hiddenAt ?? null},
      rank_band = ${opts.rankBand ?? 0},
      created_at = ${opts.stitches[0]?.createdAt ?? lastAt}
    where id = ${threadId}`;
  return { threadId, stitchIds, hands };
}

async function seedBlock(
  blockerId: string,
  threadId: string,
  handId: string,
): Promise<void> {
  await owner().sql`
    insert into thread_blocks (blocker_id, thread_id, hand_id)
    values (${blockerId}, ${threadId}, ${handId})`;
}

function collectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key);
      collectKeys(entry, out);
    }
  }
  return out;
}

const BANNED_KEY = /rank|keepcount|threadcount|userid|writerid|owner|author/i;

function threadIds(results: Awaited<ReturnType<typeof search>>): string[] {
  return results.threads.map((entry) => entry.card.id);
}

describeDb("plan 07 search (integration)", () => {
  it("typo query matches the intended thread with a windowed snippet", async () => {
    const word = `lantern${uniq()}`;
    const seeded = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: `the ${word} swayed over the quiet harbour`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const typo = word.slice(0, -1); // drop the last letter
    const results = await search(
      signedOutViewer(),
      { q: typo, scope: "threads" },
      deps(),
    );
    expect(threadIds(results)).toContain(seeded.threadId);
    const entry = results.threads.find((row) => row.card.id === seeded.threadId);
    expect(entry?.snippet).not.toBeNull();
    const hits = (entry?.snippet?.ranges ?? []).map(
      ([start, end]) => entry?.snippet?.text.slice(start, end) ?? "",
    );
    // A dropped-final-letter typo hits the prefix tier, which marks
    // only the matched characters (flows#5) — the typo itself.
    expect(hits).toEqual([typo]);
    expect(entry?.snippet?.text).toContain(word);
  });

  it("named match carries matchedStitchId; anonymous match omits the key", async () => {
    const namedWord = `namedword${uniq()}`;
    const anonWord = `anonword${uniq()}`;
    const writer = await seedWriter({ penName: `pen${uniq()}` });
    const named = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: writer.penName,
          text: `a ${namedWord} in the first stitch`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const anon = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: `a ${anonWord} in the only stitch`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const namedResults = await search(
      signedOutViewer(),
      { q: namedWord, scope: "threads" },
      deps(),
    );
    const namedEntry = namedResults.threads.find(
      (row) => row.card.id === named.threadId,
    );
    expect(namedEntry).toBeDefined();
    expect(Object.keys(namedEntry ?? {}).sort()).toEqual([
      "card",
      "matchedStitchId",
      "snippet",
    ]);
    expect(namedEntry?.matchedStitchId).toBe(named.stitchIds[0]);
    expect(Object.keys(namedEntry?.snippet ?? {}).sort()).toEqual(["ranges", "text"]);

    const anonResults = await search(
      signedOutViewer(),
      { q: anonWord, scope: "threads" },
      deps(),
    );
    const anonEntry = anonResults.threads.find((row) => row.card.id === anon.threadId);
    expect(anonEntry).toBeDefined();
    expect(Object.keys(anonEntry ?? {}).sort()).toEqual(["card", "snippet"]);
    expect(anonEntry !== undefined && "matchedStitchId" in anonEntry).toBe(false);
    expect(Object.keys(anonEntry?.snippet ?? {}).sort()).toEqual(["ranges", "text"]);
  });

  it("payload scan finds no rank/count/identity keys or stitch timestamps", async () => {
    const word = `scanword${uniq()}`;
    const writer = await seedWriter({ penName: `scanpen${uniq()}` });
    const tag = `scantag${uniq()}`;
    const seeded = await seedThread({
      tags: [tag],
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: writer.penName,
          text: `the ${word} rests here quietly`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const results = await search(signedOutViewer(), { q: word }, deps());
    const entry = results.threads.find((row) => row.card.id === seeded.threadId);
    expect(entry).toBeDefined();
    const threadKeys = collectKeys(results.threads);
    for (const key of threadKeys) {
      expect(key, `thread payload key ${key}`).not.toMatch(BANNED_KEY);
    }
    expect(threadKeys.has("createdAt")).toBe(false);
    const writerResults = await search(
      signedOutViewer(),
      { q: `@${writer.penName}` },
      deps(),
    );
    expect(writerResults.writers.map((row) => row.penName)).toContain(writer.penName);
    for (const key of collectKeys(writerResults.writers)) {
      expect(key, `writer payload key ${key}`).not.toMatch(BANNED_KEY);
    }
    const tagResults = await search(signedOutViewer(), { q: `#${tag}` }, deps());
    expect(tagResults.tags).toContainEqual({ tag });
    for (const row of tagResults.tags) {
      expect(Object.keys(row)).toEqual(["tag"]);
    }
  });

  it("@writer tiers exact over prefix, skeleton finds split pens, marks resolve", async () => {
    const base = `quay${uniq()}`;
    const exactPen = base;
    const prefixPen = `${base}light`;
    const exactWriter = await seedWriter({ penName: exactPen });
    const prefixWriter = await seedWriter({ penName: prefixPen });
    const exactMark = await seedHandMark(exactWriter.userId);
    await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: exactPen,
          handMarkId: exactMark,
          text: "a named opening line for the exact pen",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: prefixPen,
          text: "a named opening line for the prefix pen",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: prefixWriter.penName,
          text: "second named line keeping the prefix pen visible",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const results = await search(signedOutViewer(), { q: `@${base}` }, deps());
    const pens = results.writers.map((row) => row.penName);
    expect(pens).toContain(exactPen);
    expect(pens).toContain(prefixPen);
    expect(pens.indexOf(exactPen)).toBeLessThan(pens.indexOf(prefixPen));
    expect(results.writers).toHaveLength(2);
    expect(results.tags).toEqual([]);
    expect(results.threads).toEqual([]);
    const exactRow = results.writers.find((row) => row.penName === exactPen);
    expect(exactRow?.handMark?.id).toBe(exactMark);

    // Skeleton: single-letter tokens score zero token-wise, so only
    // the confusable-fold skeleton equality can surface this pen.
    const letters = uniq().slice(0, 6).split("");
    const splitPen = letters.join(" ");
    await seedWriter({ penName: splitPen });
    await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: splitPen,
          text: "a named opening for the split pen",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const skeletonResults = await search(
      signedOutViewer(),
      { q: `@${letters.join("")}` },
      deps(),
    );
    expect(skeletonResults.writers.map((row) => row.penName)).toContain(splitPen);

    // Claimed but never named: invisible in the writers group (D-46).
    const ghostPen = `ghost${uniq()}`;
    await seedWriter({ penName: ghostPen });
    const ghostResults = await search(
      signedOutViewer(),
      { q: `@${ghostPen}` },
      deps(),
    );
    expect(ghostResults.writers.map((row) => row.penName)).not.toContain(ghostPen);
  });

  it("#tag scope returns tag rows and tag-scored threads; title-only has no snippet", async () => {
    const tag = `tagword${uniq()}`;
    const titleWord = `titleword${uniq()}`;
    const tagged = await seedThread({
      tags: [tag],
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "an ordinary opening with nothing to find",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const titled = await seedThread({
      title: `about ${titleWord} tonight`,
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "an ordinary opening with nothing to find either",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const tagResults = await search(signedOutViewer(), { q: `#${tag}` }, deps());
    expect(tagResults.tags).toContainEqual({ tag });
    const tagEntry = tagResults.threads.find((row) => row.card.id === tagged.threadId);
    expect(tagEntry).toBeDefined();
    expect(tagEntry?.snippet).toBeNull();
    expect(tagEntry !== undefined && "matchedStitchId" in tagEntry).toBe(false);
    expect(tagResults.writers).toEqual([]);

    const titleResults = await search(
      signedOutViewer(),
      { q: titleWord, scope: "threads" },
      deps(),
    );
    const titleEntry = titleResults.threads.find(
      (row) => row.card.id === titled.threadId,
    );
    expect(titleEntry).toBeDefined();
    expect(titleEntry?.snippet).toBeNull();
    expect(titleEntry !== undefined && "matchedStitchId" in titleEntry).toBe(false);
  });

  it("tags order by tier then name, never by thread count", async () => {
    const base = `al${uniq()}`;
    const alder = `${base}alder`;
    const alpine = `${base}alpine`;
    const opening = (text: string): StitchSeed => ({
      handKey: "opener",
      signature: "anonymous",
      text,
      createdAt: "2026-06-10T09:00:00.000Z",
    });
    await seedThread({ tags: [alder], stitches: [opening("one alder opening")] });
    for (let index = 0; index < 3; index += 1) {
      await seedThread({ tags: [alpine], stitches: [opening("one alpine opening")] });
    }
    const results = await search(signedOutViewer(), { q: `#${base}al` }, deps());
    const ours = results.tags.map((row) => row.tag).filter((tag) => tag.startsWith(base));
    expect(ours).toEqual([alder, alpine]);
  });

  it("reader languages filter threads unless allLanguages; writers stay unfiltered", async () => {
    const word = `faroword${uniq()}`;
    const writer = await seedWriter({ penName: `faropen${uniq()}` });
    const seeded = await seedThread({
      lang: "es",
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: writer.penName,
          text: `un ${word} en la primera linea`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const enViewer = signedOutViewer(["en"]);
    const filtered = await search(enViewer, { q: word, scope: "threads" }, deps());
    expect(threadIds(filtered)).not.toContain(seeded.threadId);
    const all = await search(
      enViewer,
      { q: word, scope: "threads", allLanguages: true },
      deps(),
    );
    expect(threadIds(all)).toContain(seeded.threadId);
    const writers = await search(enViewer, { q: `@${writer.penName}` }, deps());
    expect(writers.writers.map((row) => row.penName)).toContain(writer.penName);
  });

  it("hidden threads and hidden openings never surface", async () => {
    const hiddenWord = `hiddenword${uniq()}`;
    const openingWord = `openingword${uniq()}`;
    const hidden = await seedThread({
      hiddenAt: "2026-06-15T09:00:00.000Z",
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: `the ${hiddenWord} sleeps here`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const openingHidden = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "a hidden opening line",
          createdAt: "2026-06-10T09:00:00.000Z",
          hiddenAt: "2026-06-15T09:00:00.000Z",
        },
        {
          handKey: "other",
          signature: "anonymous",
          text: `the ${openingWord} answers here`,
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const hiddenResults = await search(
      signedOutViewer(),
      { q: hiddenWord, scope: "threads" },
      deps(),
    );
    expect(threadIds(hiddenResults)).not.toContain(hidden.threadId);
    const openingResults = await search(
      signedOutViewer(),
      { q: openingWord, scope: "threads" },
      deps(),
    );
    expect(threadIds(openingResults)).not.toContain(openingHidden.threadId);
  });

  it("blocked hand stitches never match; opening-blocked threads vanish in every scope", async () => {
    const blocker = await seedWriter({ penName: `blocker${uniq()}` });
    const blockedWord = `blockedword${uniq()}`;
    const thread = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "a neutral opening line here",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "other",
          signature: "anonymous",
          text: `the ${blockedWord} hides in this stitch`,
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const otherHand = thread.hands.get("other");
    if (otherHand === undefined) throw new Error("seed hand missing");
    await seedBlock(blocker.userId, thread.threadId, otherHand);
    const blockedResults = await search(
      blocker.viewer,
      { q: blockedWord, scope: "threads" },
      deps(),
    );
    expect(threadIds(blockedResults)).not.toContain(thread.threadId);
    const openResults = await search(
      signedOutViewer(),
      { q: blockedWord, scope: "threads" },
      deps(),
    );
    expect(threadIds(openResults)).toContain(thread.threadId);

    const openerWord = `openerword${uniq()}`;
    const openerTag = `openertag${uniq()}`;
    const openerPen = `openpen${uniq()}`;
    const openerWriter = await seedWriter({ penName: openerPen });
    const opened = await seedThread({
      tags: [openerTag],
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: openerPen,
          text: `the ${openerWord} opens this thread`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const openerHand = opened.hands.get("opener");
    if (openerHand === undefined) throw new Error("seed hand missing");
    await seedBlock(blocker.userId, opened.threadId, openerHand);
    for (const query of [
      { q: openerWord },
      { q: openerWord, scope: "threads" as const },
      { q: `#${openerTag}` },
    ]) {
      const results = await search(blocker.viewer, query, deps());
      expect(threadIds(results), JSON.stringify(query)).not.toContain(opened.threadId);
    }
    const tagScope = await search(blocker.viewer, { q: `#${openerTag}` }, deps());
    expect(tagScope.tags.map((row) => row.tag)).not.toContain(openerTag);
    // Writers are not block-filtered: the profile tap target applies
    // opening-block to its contents instead (F21).
    const writers = await search(blocker.viewer, { q: `@${openerPen}` }, deps());
    expect(writers.writers.map((row) => row.penName)).toContain(openerPen);
    expect(openerWriter.viewer.kind).toBe("signed-in");
  });

  it("a stitch in the current minute is withheld until the bucket closes", async () => {
    const word = `minuteproof${uniq()}`;
    const seeded = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "an older opening line here",
          createdAt: "2026-06-19T09:00:00.000Z",
        },
        {
          handKey: "other",
          signature: "anonymous",
          text: `the ${word} lands this minute`,
          createdAt: "2026-06-20T12:00:00.000Z",
        },
      ],
    });
    const during = await search(
      signedOutViewer(),
      { q: word, scope: "threads" },
      deps(new Date("2026-06-20T12:00:30.000Z")),
    );
    expect(threadIds(during)).not.toContain(seeded.threadId);
    const after = await search(
      signedOutViewer(),
      { q: word, scope: "threads" },
      deps(new Date("2026-06-20T12:01:00.000Z")),
    );
    expect(threadIds(after)).toContain(seeded.threadId);
  });

  it("one-grapheme queries empty only the threads group", async () => {
    const pen = `q${uniq()}`;
    const tag = `q${uniq()}`;
    await seedWriter({ penName: pen });
    await seedThread({
      tags: [tag],
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: pen,
          text: `the ${pen} pen opens quietly here`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const results = await search(signedOutViewer(), { q: "q" }, deps());
    expect(results.threads).toEqual([]);
    expect(results.writers.map((row) => row.penName)).toContain(pen);
    expect(results.tags.map((row) => row.tag)).toContain(tag);
  });

  it("limit clamp and the q cap empty or slice groups server-side", async () => {
    const word = `limitword${uniq()}`;
    const seeded = await seedThread({
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: `the ${word} counts carefully`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const zero = await search(signedOutViewer(), { q: word, limit: 0 }, deps());
    expect(zero).toEqual({ writers: [], tags: [], threads: [] });
    const one = await search(signedOutViewer(), { q: word, limit: 1 }, deps());
    expect(one.threads).toHaveLength(1);
    expect(threadIds(one)).toContain(seeded.threadId);
    const overlong = await search(
      signedOutViewer(),
      { q: "a".repeat(101) },
      deps(),
    );
    expect(overlong).toEqual({ writers: [], tags: [], threads: [] });
  });

  it("Japanese substring matches with a char-window snippet; rank_band breaks tier ties", async () => {
    const jaThread = await seedThread({
      lang: "ja",
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "夜空の向こうに銀河が見える丘の上",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const jaResults = await search(
      signedOutViewer(),
      { q: "銀河", scope: "threads" },
      deps(),
    );
    expect(threadIds(jaResults)).toContain(jaThread.threadId);
    const jaEntry = jaResults.threads.find((row) => row.card.id === jaThread.threadId);
    const hits = (jaEntry?.snippet?.ranges ?? []).map(
      ([start, end]) => jaEntry?.snippet?.text.slice(start, end) ?? "",
    );
    expect(hits).toContain("銀河");

    const word = `rankword${uniq()}`;
    const newer = await seedThread({
      rankBand: 1,
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: `the ${word} rests in the newer thread`,
          createdAt: "2026-06-12T09:00:00.000Z",
        },
      ],
    });
    const banded = await seedThread({
      rankBand: 5,
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: `the ${word} rests in the banded thread`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const ranked = await search(
      signedOutViewer(),
      { q: word, scope: "threads" },
      deps(),
    );
    const ids = threadIds(ranked).filter(
      (id) => id === newer.threadId || id === banded.threadId,
    );
    expect(ids).toEqual([banded.threadId, newer.threadId]);
  });

  it("suggestTags scopes to the visible corpus and orders without counts", async () => {
    const esTag = `esug${uniq()}`;
    await seedThread({
      lang: "es",
      tags: [esTag],
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "una apertura en espanol aqui",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const enViewer = signedOutViewer(["en"]);
    expect(await suggestTags(enViewer, esTag, deps())).not.toContain(esTag);
    expect(await suggestTags(signedOutViewer(), esTag, deps())).toContain(esTag);

    const blocker = await seedWriter({ penName: `sugblock${uniq()}` });
    const blockedTag = `sugblocked${uniq()}`;
    const opened = await seedThread({
      tags: [blockedTag],
      stitches: [
        {
          handKey: "opener",
          signature: "anonymous",
          text: "an opening whose tag stays hidden from the blocker",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
      ],
    });
    const openerHand = opened.hands.get("opener");
    if (openerHand === undefined) throw new Error("seed hand missing");
    await seedBlock(blocker.userId, opened.threadId, openerHand);
    expect(await suggestTags(blocker.viewer, blockedTag, deps())).not.toContain(
      blockedTag,
    );
    expect(await suggestTags(signedOutViewer(), blockedTag, deps())).toContain(
      blockedTag,
    );

    const base = `sg${uniq()}`;
    const alder = `${base}alder`;
    const alpine = `${base}alpine`;
    const opening = (text: string): StitchSeed => ({
      handKey: "opener",
      signature: "anonymous",
      text,
      createdAt: "2026-06-10T09:00:00.000Z",
    });
    await seedThread({ tags: [alder], stitches: [opening("suggest alder opening")] });
    for (let index = 0; index < 3; index += 1) {
      await seedThread({ tags: [alpine], stitches: [opening("suggest alpine opening")] });
    }
    const suggestions = await suggestTags(signedOutViewer(), `${base}al`, deps());
    expect(suggestions.filter((tag) => tag.startsWith(base))).toEqual([alder, alpine]);
    const empty = await suggestTags(signedOutViewer(), "", deps());
    expect(empty.length).toBeLessThanOrEqual(10);
    expect(empty).toEqual([...empty].sort());
  });

  it("2k fixture: p95 inside budget; pathological query empties fast", async () => {
    const sql = owner().sql;
    await sql.begin(async (tx) => {
      for (let index = 0; index < 2000; index += 1) {
        const threadId = randomUUID();
        const handId = randomUUID();
        const stitchId = randomUUID();
        const counted = countForText(`commonword filler token number${index} rests`);
        await tx`
          insert into threads (id, form, title, lang, seed_word, opener_hand_id)
          values (${threadId}, ${"fragment"}, null, ${"en"}, null, ${handId})`;
        await tx`
          insert into stitches
            (id, thread_id, hand_id, seq, signature, display_pen_name,
             hand_mark_id, text, word_count, grapheme_count, count_unit,
             created_at, hidden_at)
          values (${stitchId}, ${threadId}, ${handId}, 1, ${"anonymous"}, null, null,
            ${`commonword filler token number${index} rests`},
            ${counted.units}, ${counted.graphemes}, ${counted.unit},
            ${"2026-06-10T09:00:00.000Z"}, null)`;
        await tx`
          update threads set stitch_count = 8, word_count = ${counted.units},
            last_stitch_at = ${"2026-06-21T09:00:00.000Z"},
            created_at = ${"2026-06-10T09:00:00.000Z"}
          where id = ${threadId}`;
      }
    });

    const measure = async (query: { q: string }): Promise<number> => {
      const started = performance.now();
      await search(signedOutViewer(), query, deps());
      return performance.now() - started;
    };
    const warm = await search(
      signedOutViewer(),
      { q: "commonword" },
      deps(),
    );
    expect(warm.threads).toHaveLength(20);
    await measure({ q: "commonword" });
    const samples: number[] = [];
    for (let run = 0; run < 15; run += 1) {
      samples.push(await measure({ q: "commonword" }));
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
    expect(
      p95,
      `p95=${p95.toFixed(1)}ms median=${(sorted[7] ?? 0).toFixed(1)}ms max=${(sorted[sorted.length - 1] ?? 0).toFixed(1)}ms`,
    ).toBeLessThan(300);

    const started = performance.now();
    const pathological = await search(
      signedOutViewer(),
      { q: "x%_\\".repeat(20) },
      deps(),
    );
    const elapsed = performance.now() - started;
    expect(pathological).toEqual({ writers: [], tags: [], threads: [] });
    expect(elapsed).toBeLessThan(1500);
  });
});
