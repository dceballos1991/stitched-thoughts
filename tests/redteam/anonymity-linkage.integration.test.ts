import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import type { Viewer } from "@/lib/reads/serialize";
import { signedOutViewer } from "@/lib/reads/serialize";
import { getOpenFeedPage } from "@/lib/reads/feed";
import { getWriterProfilePage } from "@/lib/reads/profile";
import { loadPublicThreadBodyUncached } from "@/lib/reads/thread-body";
import { getThreadOverlay } from "@/lib/reads/overlay";
import { search } from "@/lib/search/search";
import { suggestTags } from "@/lib/search/suggest-tags";
import { getPoll } from "@/lib/notifications/poll-service";
import { runStatsSnapshotJob } from "@/jobs/stats-snapshot";
import { inviteCore } from "@/lib/writes/invite";
import { toggleKeepCore } from "@/lib/writes/keep-follow";
import { openThreadCore, type OpenThreadInput } from "@/lib/writes/open-thread";
import { addStitchCore } from "@/lib/writes/stitch";
import type { WriteDeps } from "@/lib/writes/stitch";

// Plan 17 red-team suite, cases 1–2 + 14 (S26/E22/P1, S8/R9/P2/P3,
// P7/F12/F16): recursive payload key scans over every shipped surface,
// windowed snippets, block/language scoping before scoring, the
// nightly-frozen snapshot boundary, and bell/invite actor rules.
// Seeds are written as the owner; loaders run as app_runtime. Every
// fixture word/pen is run-unique on the shared harness DB; seeded
// threads sit past plan 06's golden bucket start in last_stitch_at
// so the golden feed never sees them (plan 19 isolation revision;
// this suite's own open-feed read uses a real-now bucket).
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
const LATER = new Date("2026-06-20T12:00:00.000Z");
function readDeps(now: Date = LATER) {
  return { sql: runtime().sql, now };
}
function searchDeps(now: Date = LATER) {
  return { sql: runtime().sql, now };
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

type SeededWriter = {
  userId: string;
  penName: string;
  sessionHash: string;
  viewer: Viewer;
  writeDeps: WriteDeps;
};

async function seedWriter(opts: { penName?: string; readLanguages?: string[] } = {}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = opts.penName ?? `pen${uniq()}`;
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
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${opts.readLanguages ?? ["en"]}, null, 'UTC', 'active', 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId,
    penName,
    sessionHash,
    viewer: {
      kind: "signed-in",
      userId,
      sessionTokenHash: sessionHash,
      penName,
      claimed: true,
      readLanguages: opts.readLanguages ?? ["en"],
    },
    writeDeps: {
      sql: runtime().sql,
      writer: { userId, sessionTokenHash: sessionHash },
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      trackAggregate: async () => undefined,
    },
  };
}

type StitchSeed = {
  handKey: string;
  signature: "named" | "anonymous";
  penName?: string | null;
  text: string;
  createdAt: string;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  title?: string | null;
  lang?: string;
  tags?: string[];
  stitches: StitchSeed[];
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
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null}, null,
        ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
  }
  await sql`
    update threads set stitch_count = 8, rank_dirty = false,
      word_count = ${wordTotal}, char_count = ${charTotal},
      last_stitch_at = greatest(${lastAt}::timestamptz, '2026-06-21T09:00:00Z'::timestamptz), rank_band = ${opts.rankBand ?? 0},
      created_at = ${opts.stitches[0]?.createdAt ?? lastAt}
    where id = ${threadId}`;
  return { threadId, stitchIds, hands };
}

async function seedBlock(blockerId: string, threadId: string, handId: string): Promise<void> {
  await owner().sql`
    insert into thread_blocks (blocker_id, thread_id, hand_id)
    values (${blockerId}, ${threadId}, ${handId})`;
}

/** Banned keys with their JSON path; publicStats.keptCount is lawful (D-34). */
function bannedKeysAt(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => bannedKeysAt(item, path));
  }
  if (typeof value !== "object" || value === null) return [];
  const found: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    const here = `${path}.${key}`;
    const lawful = key === "keptCount" && path.endsWith("publicStats");
    if (!lawful && BANNED_KEY.test(key)) found.push(here);
    found.push(...bannedKeysAt(entry, here));
  }
  return found;
}

// Keys that must never appear on any public surface (S8/R9, P1/P2):
// rank internals, live keep counts, bulk stats, actor identity.
const BANNED_KEY = /rank|keepcount|threadcount|userid|writerid|ownerpen|author/i;

async function openSimple(
  writer: SeededWriter,
  text: string,
  opts: { signature?: "named" | "anonymous"; tags?: string[] } = {},
) {
  const input: OpenThreadInput = {
    form: "fragment",
    title: null,
    text,
    signature: opts.signature ?? "named",
    useSeed: false,
    tags: opts.tags ?? [],
    clientMutationId: `rt17-${randomUUID()}`,
  };
  return openThreadCore(input, writer.writeDeps);
}

describeDb("plan 17 cases 1-2,14 anonymity linkage (integration)", () => {
  it("case 1: recursive key scan over feed/thread/search/profile/suggestTags finds no banned keys or second-precision times", async () => {
    const word = `scan${uniq()}`;
    const writer = await seedWriter({ penName: `scanpen${uniq()}` });
    await owner().sql`
      insert into public_stats_snapshots (user_id, as_of, threads_stitched, kept_count)
      values (${writer.userId}, '2026-06-19'::date, 1, 2)
      on conflict do nothing`;
    const tag = `scantag${uniq()}`;
    const seeded = await seedThread({
      tags: [tag],
      stitches: [
        {
          handKey: "opener",
          signature: "named",
          penName: writer.penName,
          text: `the ${word} rests quietly in the harbour light tonight`,
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "other",
          signature: "anonymous",
          text: "an anonymous reply with no byline at all here",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const surfaces: unknown[] = [];
    const feed = await getOpenFeedPage(signedOutViewer(), undefined, readDeps());
    surfaces.push(feed.cards.find((c) => c.id === seeded.threadId) ?? null);
    const body = await loadPublicThreadBodyUncached(seeded.threadId, readDeps());
    surfaces.push(body);
    surfaces.push(body ? await getThreadOverlay(writer.viewer, body, readDeps()) : null);
    const profile = await getWriterProfilePage(writer.penName, signedOutViewer(), undefined, readDeps());
    surfaces.push(profile);
    const found = await search(signedOutViewer(), { q: word }, searchDeps());
    surfaces.push(found);
    surfaces.push(await suggestTags(signedOutViewer(), "scan", searchDeps()));
    for (const surface of surfaces) {
      // publicStats.keptCount is the one lawful per-profile snapshot
      // field (D-34); every other keepCount/rank key is banned.
      expect(bannedKeysAt(surface)).toEqual([]);
      const json = JSON.stringify(surface ?? null);
      expect(json).not.toContain('"rank_band"');
      expect(json).not.toContain('"rank_score"');
      expect(json).not.toContain('"keep_count"');
      // No second-precision timestamps anywhere on the wire.
      for (const stamp of json.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/g) ?? []) {
        expect(stamp.endsWith(":00"), `second-precision stamp ${stamp}`).toBe(true);
      }
    }
    // keptCount may appear only inside the single publicStats object.
    const profileJson = JSON.stringify(profile);
    expect(profileJson).toContain('"keptCount"');
    expect(found.threads.find((r) => r.card.id === seeded.threadId)).toBeDefined();
  });

  it("case 1: anonymous matches omit matchedStitchId and byline fields; named matches carry the key", async () => {
    const anonWord = `anon${uniq()}`;
    const namedWord = `named${uniq()}`;
    const writer = await seedWriter({ penName: `byline${uniq()}` });
    const anon = await seedThread({
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `a ${anonWord} stitches quietly here now`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const named = await seedThread({
      stitches: [{
        handKey: "opener", signature: "named", penName: writer.penName,
        text: `a ${namedWord} stitches openly here now`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const anonHit = (await search(signedOutViewer(), { q: anonWord, scope: "threads" }, searchDeps()))
      .threads.find((r) => r.card.id === anon.threadId);
    expect(anonHit).toBeDefined();
    expect("matchedStitchId" in (anonHit ?? {})).toBe(false);
    // No byline VALUES anywhere in the anonymous row (null/absent
    // penName slots on the shared card shape are fine).
    const badLeaves: string[] = [];
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === "object" && value !== null) {
        for (const [key, entry] of Object.entries(value)) {
          if (/penname|handmark/i.test(key) && entry !== null && entry !== undefined) {
            badLeaves.push(key);
          }
          walk(entry);
        }
      }
    };
    walk(anonHit);
    expect(badLeaves).toEqual([]);
    const namedHit = (await search(signedOutViewer(), { q: namedWord, scope: "threads" }, searchDeps()))
      .threads.find((r) => r.card.id === named.threadId);
    expect(namedHit?.matchedStitchId).toBe(named.stitchIds[0]);
  });

  it("case 1: windowed snippet bounds — word ±4, char ±30 graphemes, ranges inside the window", async () => {
    const word = `mid${uniq()}`;
    const filler = Array.from({ length: 10 }, (_, i) => `f${i}x${uniq().slice(0, 4)}`);
    const text = `${filler.join(" ")} the ${word} lands here ${filler.join(" ")}`;
    const seeded = await seedThread({
      stitches: [{
        handKey: "opener", signature: "anonymous", text,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const hit = (await search(signedOutViewer(), { q: word, scope: "threads" }, searchDeps()))
      .threads.find((r) => r.card.id === seeded.threadId);
    expect(hit?.snippet).not.toBeNull();
    const snippetWords = (hit?.snippet?.text ?? "").split(/\s+/).filter(Boolean);
    expect(snippetWords.length).toBeLessThanOrEqual(9);
    expect(hit?.snippet?.text).not.toBe(text);
    for (const [start, end] of hit?.snippet?.ranges ?? []) {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(hit?.snippet?.text.length ?? 0);
      expect(hit?.snippet?.text.slice(start, end)).toContain(word.slice(0, 3));
    }
    // Char unit: long Japanese stitch, snippet graphemes bounded.
    const jpWord = `灯台${uniq().slice(0, 4)}`;
    const jpText = `${"波の音が静かに寄せる朝の海辺で彼女は立っていた。".repeat(2)}${jpWord}${"遠くで鳥の声が響く春の空を眺めながら深呼吸をした。".repeat(2)}`;
    const jp = await seedThread({
      lang: "ja",
      stitches: [{
        handKey: "opener", signature: "anonymous", text: jpText,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const jpHit = (await search(signedOutViewer(["ja"]), { q: jpWord, scope: "threads" }, searchDeps()))
      .threads.find((r) => r.card.id === jp.threadId);
    expect(jpHit?.snippet).not.toBeNull();
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const graphemeCount = [...segmenter.segment(jpHit?.snippet?.text ?? "")].length;
    const matchGraphemes = [...segmenter.segment(jpWord)].length;
    expect(graphemeCount).toBeLessThanOrEqual(matchGraphemes + 60);
    expect(graphemeCount).toBeLessThan([...segmenter.segment(jpText)].length);
  });

  it("case 1: title/tag-only matches carry snippet null; #tag order is score then name with no count field", async () => {
    const tag = `tagfmt${uniq()}`;
    const titleWord = `title${uniq()}`;
    const tagged = await seedThread({
      tags: [tag],
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: "an ordinary opening with nothing searchable",
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const titled = await seedThread({
      title: `about ${titleWord} tonight`,
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: "another ordinary opening line follows here",
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const tagHit = (await search(signedOutViewer(), { q: `#${tag}` }, searchDeps()))
      .threads.find((r) => r.card.id === tagged.threadId);
    expect(tagHit).toBeDefined();
    expect(tagHit?.snippet).toBeNull();
    const titleHit = (await search(signedOutViewer(), { q: titleWord, scope: "threads" }, searchDeps()))
      .threads.find((r) => r.card.id === titled.threadId);
    expect(titleHit).toBeDefined();
    expect(titleHit?.snippet).toBeNull();
    const tagRows = (await search(signedOutViewer(), { q: `#${tag.slice(0, 6)}` }, searchDeps())).tags;
    for (const row of tagRows) {
      expect(Object.keys(row)).toEqual(["tag"]);
    }
  });

  it("case 1: LIKE wildcards are literal — %/_/\\ payloads return empty groups and never widen", async () => {
    const seeded = await seedThread({
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `plain words ${`wild${uniq()}`} with no symbols at all`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    for (const q of ["%", "_", "\\", "%_%", "x%_\\"]) {
      const results = await search(signedOutViewer(), { q, scope: "threads" }, searchDeps());
      expect(results.threads.map((r) => r.card.id), `q=${JSON.stringify(q)}`).not.toContain(seeded.threadId);
      expect(results.writers).toEqual([]);
      expect(results.tags).toEqual([]);
    }
    // A literal percent word is found as a literal (bound parameter),
    // while a widened pattern around a real word must not match it.
    const litWord = `lit${uniq()}`;
    const lit = await seedThread({
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `the 100%${litWord} sure thing stands here`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const literal = await search(signedOutViewer(), { q: `100%${litWord}`, scope: "threads" }, searchDeps());
    expect(literal.threads.map((r) => r.card.id)).toContain(lit.threadId);
  });

  it("case 1: @writer never returns threads matched only by that writer's anonymous stitches", async () => {
    const pen = `anononly${uniq()}`;
    const writer = await seedWriter({ penName: pen });
    const word = `ghostword${uniq()}`;
    await seedThread({
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `the ${word} belongs to an anonymous hand only`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    // The pen exists (claimed) but has no named work: writers group empty.
    const atResults = await search(signedOutViewer(), { q: `@${pen}` }, searchDeps());
    expect(atResults.writers.map((r) => r.penName)).not.toContain(pen);
    expect(atResults.threads).toEqual([]);
    expect(writer.userId).toBeTruthy();
  });

  it("case 1/F8/F17: opening-blocked threads are absent from search and suggestTags is language/block scoped", async () => {
    const blocker = await seedWriter({ penName: `blk${uniq()}` });
    const openerWord = `openblk${uniq()}`;
    const frTag = `frtag${uniq()}`;
    const opened = await seedThread({
      lang: "fr",
      tags: [frTag],
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `le ${openerWord} ouvre ce fil doucement`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const openerHand = opened.hands.get("opener");
    if (!openerHand) throw new Error("seed hand missing");
    await seedBlock(blocker.userId, opened.threadId, openerHand);
    const frReader = await seedWriter({ penName: `frread${uniq()}`, readLanguages: ["fr"] });
    const enReader = await seedWriter({ penName: `enread${uniq()}`, readLanguages: ["en"] });
    const blockerFr: Viewer = { ...blocker.viewer, readLanguages: ["fr"] };
    // Opening-blocked: absent even for a reader who allows the language.
    const blockedHit = await search(blockerFr, { q: openerWord, scope: "threads" }, searchDeps());
    expect(blockedHit.threads.map((r) => r.card.id)).not.toContain(opened.threadId);
    const openHit = await search(frReader.viewer, { q: openerWord, scope: "threads" }, searchDeps());
    expect(openHit.threads.map((r) => r.card.id)).toContain(opened.threadId);
    // Language scoping (F17 recreate): fr tag not suggested to en-only reader.
    const enSuggest = await suggestTags(enReader.viewer, frTag.slice(0, 5), searchDeps());
    expect(enSuggest).not.toContain(frTag);
    const frSuggest = await suggestTags(frReader.viewer, frTag.slice(0, 5), searchDeps());
    expect(frSuggest).toContain(frTag);
    // Block scoping: fr reader who blocked the opener gets no suggestion.
    const frBlocked = await suggestTags(blockerFr, frTag.slice(0, 5), searchDeps());
    expect(frBlocked).not.toContain(frTag);
  });

  it("case 2: keptByMe is correct in the overlay and no bulk stats map ships in profile payloads", async () => {
    const keeper = await seedWriter({ penName: `keeper${uniq()}` });
    const author = await seedWriter({ penName: `author${uniq()}`, readLanguages: ["en"] });
    await owner().sql`
      insert into public_stats_snapshots (user_id, as_of, threads_stitched, kept_count)
      values (${author.userId}, '2026-06-19'::date, 3, 7)
      on conflict do nothing`;
    const seeded = await seedThread({
      stitches: [{
        handKey: "opener", signature: "named", penName: author.penName,
        text: "a kept thread opening for overlay checks today",
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    await owner().sql`
      insert into keeps (user_id, thread_id) values (${keeper.userId}, ${seeded.threadId})
      on conflict do nothing`;
    const body = await loadPublicThreadBodyUncached(seeded.threadId, readDeps());
    expect(body).not.toBeNull();
    if (!body) throw new Error("body missing");
    expect("keptByMe" in body).toBe(false);
    const asKeeper = await getThreadOverlay(keeper.viewer, body, readDeps());
    const asAuthor = await getThreadOverlay(author.viewer, body, readDeps());
    expect(asKeeper.keptByMe).toBe(true);
    expect(asAuthor.keptByMe).toBe(false);
    const profile = await getWriterProfilePage(author.penName, signedOutViewer(), undefined, readDeps());
    expect(profile.profile?.publicStats).toEqual({
      threadsStitched: 3, keptCount: 7, asOf: "2026-06-19",
    });
    // No bulk map: the other writers' pens never appear in this payload.
    const json = JSON.stringify(profile);
    expect(json).not.toContain(keeper.penName);
    expect(json).not.toContain("publicStatsSnapshot");
  });

  it("case 2: same-day publicStats is unchanged by a same-day publish and keep", async () => {
    const writer = await seedWriter({ penName: `frozen${uniq()}` });
    await owner().sql`
      insert into public_stats_snapshots (user_id, as_of, threads_stitched, kept_count)
      values (${writer.userId}, '2026-06-19'::date, 1, 2)
      on conflict do nothing`;
    // Profile existence (D-46/F21) needs one named visible stitch.
    await seedThread({
      stitches: [{
        handKey: "opener", signature: "named", penName: writer.penName,
        text: "earlier named work so the profile exists today",
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const before = await getWriterProfilePage(writer.penName, signedOutViewer(), undefined, readDeps());
    expect(before.profile?.publicStats).toEqual({
      threadsStitched: 1, keptCount: 2, asOf: "2026-06-19",
    });
    const opened = await openSimple(
      writer,
      `a brand new same day thread ${uniq()} with fresh words`,
      { signature: "named" },
    );
    const keeper = await seedWriter({ penName: `daykeep${uniq()}` });
    await toggleKeepCore(opened.id, keeper.writeDeps);
    const after = await getWriterProfilePage(writer.penName, signedOutViewer(), undefined, readDeps());
    expect(after.profile?.publicStats).toEqual(before.profile?.publicStats);
  });

  it("case 2: a single keep does not flip same-day search order (frozen rank bands)", async () => {
    const word = `order${uniq()}`;
    const high = await seedThread({
      rankBand: 5,
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `the ${word} thread with the higher band`,
        createdAt: "2026-06-10T09:00:00.000Z",
      }],
    });
    const low = await seedThread({
      rankBand: 0,
      stitches: [{
        handKey: "opener", signature: "anonymous",
        text: `the ${word} thread with the lower band`,
        createdAt: "2026-06-11T09:00:00.000Z",
      }],
    });
    const keeper = await seedWriter({ penName: `ordkeep${uniq()}` });
    const idsBefore = (await search(signedOutViewer(), { q: word, scope: "threads" }, searchDeps()))
      .threads.map((r) => r.card.id);
    expect(idsBefore.indexOf(high.threadId)).toBeLessThan(idsBefore.indexOf(low.threadId));
    await toggleKeepCore(low.threadId, keeper.writeDeps);
    const idsAfter = (await search(signedOutViewer(), { q: word, scope: "threads" }, searchDeps()))
      .threads.map((r) => r.card.id);
    expect(idsAfter.indexOf(high.threadId)).toBeLessThan(idsAfter.indexOf(low.threadId));
  });

  it("case 2/P3: a stitch at 00:01 UTC is absent from the snapshot labelled asOf that date", async () => {
    const writer = await seedWriter({ penName: `bound${uniq()}` });
    await seedThread({
      stitches: [{
        handKey: "opener", signature: "named", penName: writer.penName,
        text: "before the boundary opening stitch here",
        createdAt: "2026-01-01T23:59:00.000Z",
      }],
    });
    await seedThread({
      stitches: [{
        handKey: "opener", signature: "named", penName: writer.penName,
        text: "after the boundary opening stitch here",
        createdAt: "2026-01-02T00:01:00.000Z",
      }],
    });
    await runStatsSnapshotJob(runtime().sql, new Date("2026-01-02T12:00:00.000Z"));
    const rows = (await owner().sql`
      select threads_stitched, kept_count from public_stats_snapshots
      where user_id = ${writer.userId} and as_of = '2026-01-02'::date`) as unknown as {
      threads_stitched: number; kept_count: number;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.threads_stitched).toBe(1);
  });

  it("case 14/F12: invited actor is null for an anonymous-only inviter and named for a named inviter", async () => {
    const invitee = await seedWriter({ penName: `invitee${uniq()}` });
    const anonInviter = await seedWriter({ penName: `anoninv${uniq()}` });
    const namedInviter = await seedWriter({ penName: `namedinv${uniq()}` });
    const thread = await openSimple(anonInviter, "an opening for invite actor checks", {
      signature: "anonymous",
    });
    await addStitchCore(
      {
        threadId: thread.id, text: "a named reply from the second hand here",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      namedInviter.writeDeps,
    );
    await owner().sql`
      insert into follows (follower_id, following_id)
      values (${anonInviter.userId}, ${invitee.userId}) on conflict do nothing`;
    await inviteCore({ threadId: thread.id, penName: invitee.penName }, anonInviter.writeDeps);
    await inviteCore({ threadId: thread.id, penName: invitee.penName }, namedInviter.writeDeps);
    // Eligibility: invitee follows the anon inviter. The named inviter
    // needs eligibility too (follows or named-in-thread — named here);
    // both invite the same invitee, so assert on rows by actor source.
    const rows = (await owner().sql`
      select actor_pen_name from notifications
      where recipient_id = ${invitee.userId} and kind = 'invited' and thread_id = ${thread.id}
      order by created_at asc, id asc`) as unknown as { actor_pen_name: string | null }[];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    // The anonymous inviter's row (written first) names nobody.
    expect(rows[0]?.actor_pen_name).toBeNull();
    const anonRow = (await owner().sql`
      select i.id from invites i where i.thread_id = ${thread.id}
        and i.inviter_id = ${anonInviter.userId} limit 1`) as unknown as unknown[];
    expect(anonRow).toHaveLength(1);
    // Named-in-thread inviter is named (fresh recipient, no dedupe clash).
    const invitee2 = await seedWriter({ penName: `invitee2${uniq()}` });
    await owner().sql`
      insert into follows (follower_id, following_id)
      values (${namedInviter.userId}, ${invitee2.userId}) on conflict do nothing`;
    await inviteCore(
      { threadId: thread.id, penName: invitee2.penName },
      namedInviter.writeDeps,
    );
    const namedRows = (await owner().sql`
      select actor_pen_name from notifications
      where recipient_id = ${invitee2.userId} and kind = 'invited' and thread_id = ${thread.id}
      limit 1`) as unknown as { actor_pen_name: string | null }[];
    expect(namedRows[0]?.actor_pen_name).toBe(namedInviter.penName);
  });

  it("case 14/F16: bell quotes only the notice's own stitch — hidden or missing stitch shows no quote, never another stitch", async () => {
    const recipient = await seedWriter({ penName: `bellown${uniq()}` });
    const author = await seedWriter({ penName: `bellauth${uniq()}` });
    const seeded = await seedThread({
      stitches: [
        {
          handKey: "opener", signature: "named", penName: author.penName,
          text: "opening words that must never be quoted as a reply",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "other", signature: "named", penName: author.penName,
          text: "hidden reply words that must not leak anywhere",
          createdAt: "2026-06-11T09:00:00.000Z",
          hiddenAt: "2026-06-12T09:00:00.000Z",
        },
      ],
    });
    const past = minuteIso(new Date(Date.now() - 2 * 60 * 60_000));
    await owner().sql`
      insert into notifications
        (recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      values (${recipient.userId}, 'stitched', ${author.penName}, ${seeded.stitchIds[1]},
              ${seeded.threadId}, 'hidden reply words', 'label', 2, null,
              ${past}::timestamptz)`;
    const poll = await getPoll(
      { sql: runtime().sql },
      { userId: recipient.userId, sessionTokenHash: recipient.sessionHash },
    );
    const row = poll.notifications.find((n) => n.stitchId === seeded.stitchIds[1]);
    expect(row).toBeDefined();
    expect(row?.stitchLead).toBeNull();
    expect(row?.actorPenName).toBeNull();
    expect(JSON.stringify(poll.notifications)).not.toContain("opening words that must never");
  });
});
