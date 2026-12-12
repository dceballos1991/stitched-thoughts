// Crawler-facing reads (SEO-A): the sitemap inventory, the writer
// existence predicate behind /w metadata, and the /tag hub pages.
//
// Every predicate here mirrors the shipped read paths so a crawler
// sees exactly what a signed-out reader may see (D-46, D-35):
// - a thread counts only when it is not hidden, its opening is not
//   hidden, and (for knotted listings) it is knotted with its last
//   stitch outside the current-minute bucket (feed.ts knotted page).
// - a writer exists only with at least one named, visible stitch in
//   such a thread; nonexistent, unclaimed, never-named and deleted
//   writers are the same "no" (profile.ts). Banned writers keep the
//   profile.ts reading: existence is named work, not status (only
//   deleted tombstones vanish).
// - tag hubs list knotted threads only and never surface a count of
//   stitches, hands or keeps (F9); tags_daily_counts stays nightly
//   suggestion data and is not read here.
//
// All queries are viewer-independent SELECTs on public tables; no
// restricted schema, no session, no definer call.
import { dateKeyOf, minuteBucketStart, resolveExec, type ReadDeps } from "./serialize";
import { threadBodyLabel, type ThreadLabelSource } from "@/lib/seo/indexing";

export const SITEMAP_LIMIT = 5000;
export const TAG_PAGE_SIZE = 20;

/** True iff the writer passes the D-46 profile-existence predicate. */
export async function writerExistsNamed(
  penName: string,
  deps?: ReadDeps,
): Promise<boolean> {
  const exec = resolveExec(deps);
  const writerRows = (await exec`
    select status from writer_profiles
    where pen_name = ${penName} limit 1`) as unknown as { status: string }[];
  const writer = writerRows[0];
  if (writer === undefined || writer.status === "deleted") {
    return false;
  }
  const rows = (await exec`
    select exists(
      select 1 from stitches s
      join threads t on t.id = s.thread_id
      where s.display_pen_name = ${penName} and s.signature = 'named'
        and s.hidden_at is null and t.hidden_at is null
        and not exists (
          select 1 from stitches o
          where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
        )
    ) as present`) as unknown as { present: boolean }[];
  return rows[0]?.present === true;
}

export type SitemapThread = { id: string; knottedDay: string };

/** Knotted, visible threads for the sitemap, newest knotted first. */
export async function getSitemapThreads(
  deps?: ReadDeps,
  limit: number = SITEMAP_LIMIT,
): Promise<SitemapThread[]> {
  const exec = resolveExec(deps);
  const bucketStart = minuteBucketStart(deps);
  const rows = (await exec`
    select t.id, t.knotted_at as at
    from threads t
    where t.knotted_at is not null and t.hidden_at is null
      and t.last_stitch_at < ${bucketStart.toISOString()}
      and not exists (
        select 1 from stitches o
        where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
      )
    order by t.knotted_at desc, t.id desc
    limit ${limit}`) as unknown as { id: string; at: Date | string }[];
  return rows.map((row) => ({ id: row.id, knottedDay: dateKeyOf(row.at) }));
}

/** Writers with at least one visible named stitch (S4), pen name asc. */
export async function getSitemapWriters(
  deps?: ReadDeps,
  limit: number = SITEMAP_LIMIT,
): Promise<string[]> {
  const exec = resolveExec(deps);
  const rows = (await exec`
    select distinct s.display_pen_name as pen_name
    from stitches s
    join threads t on t.id = s.thread_id
    join writer_profiles wp on wp.pen_name = s.display_pen_name
    where s.signature = 'named' and s.hidden_at is null
      and s.display_pen_name is not null
      and t.hidden_at is null and wp.status <> 'deleted'
      and not exists (
        select 1 from stitches o
        where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
      )
    order by s.display_pen_name asc
    limit ${limit}`) as unknown as { pen_name: string }[];
  return rows.map((row) => row.pen_name);
}

/** Tags carried by at least three knotted visible threads (S6). */
export async function getIndexableTags(
  deps?: ReadDeps,
  limit: number = SITEMAP_LIMIT,
): Promise<string[]> {
  const exec = resolveExec(deps);
  const bucketStart = minuteBucketStart(deps);
  const rows = (await exec`
    select tt.tag_id as tag
    from thread_tags tt
    join threads t on t.id = tt.thread_id
    where t.knotted_at is not null and t.hidden_at is null
      and t.last_stitch_at < ${bucketStart.toISOString()}
      and not exists (
        select 1 from stitches o
        where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
      )
    group by tt.tag_id
    having count(distinct tt.thread_id) >= 3
    order by tt.tag_id asc
    limit ${limit}`) as unknown as { tag: string }[];
  return rows.map((row) => row.tag);
}

/**
 * The knotted count alone, for metadata: the minute bucket is taken
 * in SQL (date_trunc on the database clock) so metadata generation
 * reads no JavaScript clock during prerendering. The page loader
 * below keeps the app-clock bucket for feed parity.
 */
export async function getTagKnottedCount(
  tag: string,
  deps?: ReadDeps,
): Promise<number> {
  const exec = resolveExec(deps);
  const rows = (await exec`
    select count(distinct t.id)::int as n
    from thread_tags tt
    join threads t on t.id = tt.thread_id
    where tt.tag_id = ${tag} and t.knotted_at is not null and t.hidden_at is null
      and t.last_stitch_at < date_trunc('minute', now())
      and not exists (
        select 1 from stitches o
        where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
      )`) as unknown as { n: number }[];
  return rows[0]?.n ?? 0;
}

export type TagThreadRow = { id: string; label: string; knottedDay: string };

export type TagPageData = {
  /** Knotted visible threads carrying the tag, all of them counted. */
  knottedCount: number;
  /** The first page, newest knotted first. */
  threads: TagThreadRow[];
};

/**
 * One /tag hub page in http mode: the knotted count (indexability
 * gate, S6) and the newest knotted threads with their public
 * labels. Labels reuse the title-or-opening-words rule over the
 * title and seq-1 text selected here. Request-scope callers pass
 * `now` read after `await io()` (tag page); the loader reads no
 * clock of its own when given one.
 */
export async function getTagPage(
  tag: string,
  deps?: ReadDeps,
): Promise<TagPageData> {
  const exec = resolveExec(deps);
  const bucketStart = minuteBucketStart(deps);
  const rows = (await exec`
    select t.id, t.title, t.knotted_at as at, o.text as opening_text
    from thread_tags tt
    join threads t on t.id = tt.thread_id
    join stitches o on o.thread_id = t.id and o.seq = 1
    where tt.tag_id = ${tag} and t.knotted_at is not null and t.hidden_at is null
      and t.last_stitch_at < ${bucketStart.toISOString()}
      and o.hidden_at is null
    order by t.knotted_at desc, t.id desc
    limit ${TAG_PAGE_SIZE}`) as unknown as {
    id: string;
    title: string | null;
    opening_text: string;
    at: Date | string;
  }[];
  const counted = (await exec`
    select count(distinct t.id)::int as n
    from thread_tags tt
    join threads t on t.id = tt.thread_id
    where tt.tag_id = ${tag} and t.knotted_at is not null and t.hidden_at is null
      and t.last_stitch_at < ${bucketStart.toISOString()}
      and not exists (
        select 1 from stitches o
        where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
      )`) as unknown as { n: number }[];
  return {
    knottedCount: counted[0]?.n ?? 0,
    threads: rows.map((row) => ({
      id: row.id,
      label: threadBodyLabel({
        title: row.title,
        stitches: [{ text: row.opening_text }],
      } as ThreadLabelSource),
      knottedDay: dateKeyOf(row.at),
    })),
  };
}
