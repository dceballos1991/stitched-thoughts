// Publish transaction (plan 05, D-04/D-15/D-39): addStitch core plus
// the shared publish machinery openThread reuses. Every mutation
// re-validates with the shared domain rules before BEGIN, serialises
// on the thread row, debits the per-script spool with one conditional
// upsert, fans notifications out inside SQL, and stamps their quotes
// in the same transaction. Callers (src/data/actions.ts) resolve the
// writer through plan 03's requireWriter; only the session token
// hash crosses into SQL (setWriterGuc first in every transaction) —
// writer ids never reach a definer as arguments. Timestamps are
// stored minute-truncated via src/lib/time; the spool local date is
// derived pre-truncation inside the transaction and the timezone
// never leaves it (S24).
import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { countBucket, trackAggregate as trackAggregateFn } from "@/lib/analytics";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { StitchedError } from "@/data/errors";
import {
  countForText,
  deriveStrands,
  hasForbiddenControls,
  LIMITS,
  MAX_CONTINUATIONS_PER_STITCH,
  MAX_STRANDS_PER_THREAD,
  openBucketForCount,
  STITCH_MAX_GRAPHEMES,
  THREAD_MAX_STITCHES,
  validateTitle,
  type CountUnit,
} from "@/domain/rules";
import type { Form, HandMark, Signature, Stitch, Thread } from "@/domain/types";
import { truncateToMinute } from "@/lib/time";
import {
  rateLimitAllow,
  rateLimitRecord,
  type RateLimitBucket,
} from "@/lib/rate-limit";
import { captureServerError } from "@/lib/observability";
import {
  fetchHandMarksById,
  fetchKnottedEndsByThreadIds,
  fetchStitchesByThreadIds,
  fetchTagsByThreadIds,
  fetchThreadsByIds,
  isoMinute,
  type StitchRow,
} from "@/lib/reads/serialize";
import { invalidateThreads as defaultInvalidateThreads } from "@/lib/reads/invalidate";
import {
  colorSeqForHand,
  quoteLead,
  threadLabel,
} from "@/lib/notifications/bell-payload";
import {
  asStitchedError,
  ReplayConflictError,
  SpoolExhaustedError,
} from "./errors-map";

export type WriteWriter = { userId: string; sessionTokenHash: string };

export type WriteDeps = {
  sql: Sql;
  writer: WriteWriter;
  /** Clock injection (tests); defaults to now at call time. */
  now?: Date;
  secGpc?: boolean;
  trackAggregate?: typeof trackAggregateFn;
  invalidateThreads?: (ids: readonly string[]) => void;
  invalidateWriter?: (penName: string) => void;
};

export type Counted = ReturnType<typeof countForText>;

/** Writer-local YYYY-MM-DD of an instant in an IANA timezone. */
export function localDateInTimezone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get("year")}-${byType.get("month")}-${byType.get("day")}`;
}

/** UTC YYYY-MM-DD of an instant (seed lookup key, plan 09 alignment). */
export function utcDateKey(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/**
 * One write transaction: setWriterGuc is the first statement after
 * BEGIN, then the per-transaction lock/statement timeouts (D-39).
 */
export async function runWriteTx<T>(
  deps: WriteDeps,
  run: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  return deps.sql.begin(async (tx) => {
    await setWriterGuc(tx, deps.writer.sessionTokenHash);
    await tx`
      select set_config('lock_timeout', '2s', true),
             set_config('statement_timeout', '5s', true)
    `;
    return run(tx);
  }) as Promise<T>;
}

/** Record one burst attempt; a full bucket refuses before any lock. */
export async function recordBurstAttempt(
  deps: WriteDeps,
  bucket: RateLimitBucket,
): Promise<void> {
  const allowed = await rateLimitAllow(bucket, deps.writer.userId, deps.sql);
  await rateLimitRecord(bucket, deps.writer.userId, deps.sql);
  if (!allowed) throw new StitchedError("rate-limited");
}

/** Success-bucket allow check (the hit is recorded inside the tx). */
export async function checkDailyAllow(
  deps: WriteDeps,
  bucket: RateLimitBucket,
): Promise<void> {
  const allowed = await rateLimitAllow(bucket, deps.writer.userId, deps.sql);
  if (!allowed) throw new StitchedError("rate-limited");
}

/** Run a post-commit duty; failures report and never fail the action. */
export async function emitPostCommit(
  route: string,
  duty: () => void | Promise<void>,
): Promise<void> {
  try {
    await duty();
  } catch (error) {
    try {
      captureServerError(error, { route });
    } catch {
      // Reporting must never mask the committed result.
    }
  }
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * Shared pre-transaction stitch validation (plan 05): forbidden
 * controls refuse as `not-allowed`; no letter/digit is `no-words`;
 * per-unit stitch caps (word 50, char 120, grapheme backstop 400)
 * refuse as `too-long`.
 */
export function validatePublishText(text: string): Counted {
  if (typeof text !== "string") throw new StitchedError("unknown");
  if (hasForbiddenControls(text)) {
    throw new StitchedError("not-allowed");
  }
  if (!LETTER_OR_DIGIT.test(text)) throw new StitchedError("no-words");
  const counted = countForText(text);
  if (counted.units < 1) throw new StitchedError("no-words");
  if (counted.units > LIMITS[counted.unit].stitch) {
    throw new StitchedError("too-long");
  }
  if (counted.unit === "word" && counted.graphemes > STITCH_MAX_GRAPHEMES) {
    throw new StitchedError("too-long");
  }
  return counted;
}

export function validateSignature(signature: unknown): Signature {
  if (signature === "named" || signature === "anonymous") return signature;
  throw new StitchedError("not-allowed");
}

/**
 * Title validation for openThread (04's unit-aware validator):
 * over the unit cap or wordless refuses as `too-long`; forbidden
 * controls as `not-allowed`. Returns the trimmed title or null.
 */
export function validateOpenTitle(title: string | null | undefined): string | null {
  if (title === null || title === undefined) return null;
  if (typeof title !== "string") throw new StitchedError("unknown");
  const trimmed = title.trim();
  if (trimmed === "") return null;
  if (hasForbiddenControls(trimmed)) {
    throw new StitchedError("not-allowed");
  }
  if (!LETTER_OR_DIGIT.test(trimmed) || !validateTitle(trimmed)) {
    throw new StitchedError("too-long");
  }
  return trimmed;
}

// Quote stamping (step 10) uses plan 08's bell-payload ports as the
// single source (quoteLead / threadLabel / colorSeqForHand), so the
// stamped columns match what the bell derives and what the sim stamps.

// --- return projections built from public rows ---------------------------

async function buildThreadInTx(
  tx: TransactionSql,
  deps: WriteDeps,
  threadId: string,
  callerHandId: string | null,
): Promise<Thread> {
  const [threads, stitchesByThread, tagsByThread, keptRows, knottedEndsByThread] =
    await Promise.all([
      fetchThreadsByIds(tx, [threadId]),
      fetchStitchesByThreadIds(tx, [threadId]),
      fetchTagsByThreadIds(tx, [threadId]),
      tx`select 1 as kept from keeps
        where user_id = ${deps.writer.userId} and thread_id = ${threadId} limit 1`,
      fetchKnottedEndsByThreadIds(tx, [threadId]),
    ]);
  const thread = threads.get(threadId);
  if (thread === undefined) throw new StitchedError("not-found");
  const visible = (stitchesByThread.get(threadId) ?? []).filter(
    (stitch) => stitch.hidden_at === null,
  );
  const pinIds = visible
    .filter((stitch) => stitch.signature === "named" && stitch.hand_mark_id !== null)
    .map((stitch) => stitch.hand_mark_id as string);
  const marks = await fetchHandMarksById(tx, pinIds);
  const knottedAt = thread.knotted_at === null ? null : isoMinute(thread.knotted_at);
  /* Strands (plan 19): real parent links from the column, with the
     per-strand knot ends feeding deriveStrands. */
  const stitches: Stitch[] = visible.map((stitch) => ({
    id: stitch.id,
    threadId: thread.id,
    parentStitchId: stitch.parent_stitch_id,
    hand: stitch.hand_id,
    signature: stitch.signature as Signature,
    penName: stitch.display_pen_name,
    isMine: callerHandId !== null && stitch.hand_id === callerHandId,
    handMark:
      stitch.signature === "named" && stitch.hand_mark_id !== null
        ? (marks.get(stitch.hand_mark_id) ?? null)
        : null,
    text: stitch.text,
    createdAt: isoMinute(stitch.created_at),
  }));
  return {
    id: thread.id,
    form: thread.form as Form,
    title: thread.title,
    seed: thread.seed_word,
    tags: tagsByThread.get(threadId) ?? [],
    lang: thread.lang,
    /* Daily line (D-50): headless until plan 18 lands. */
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: isoMinute(thread.created_at),
    knottedAt,
    keptByMe: keptRows.length > 0,
    stitches,
    strands: deriveStrands(
      { stitches, knottedAt },
      knottedEndsByThread.get(threadId) ?? [],
    ),
  };
}

async function buildStitchInTx(
  tx: TransactionSql,
  stitchId: string,
): Promise<Stitch> {
  const rows = (await tx`
    select id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, hand_mark_id, text, word_count,
           grapheme_count, count_unit, created_at, hidden_at
    from stitches where id = ${stitchId} limit 1`) as unknown as StitchRow[];
  const row = rows[0];
  if (row === undefined) throw new StitchedError("not-found");
  let handMark: HandMark | null = null;
  if (row.signature === "named" && row.hand_mark_id !== null) {
    const marks = await fetchHandMarksById(tx, [row.hand_mark_id]);
    handMark = marks.get(row.hand_mark_id) ?? null;
  }
  return {
    id: row.id,
    threadId: row.thread_id,
    parentStitchId: row.parent_stitch_id,
    hand: row.hand_id,
    signature: row.signature as Signature,
    penName: row.display_pen_name,
    isMine: true,
    handMark,
    text: row.text,
    createdAt: isoMinute(row.created_at),
  };
}

/** Project one public stitch row for a caller (thread-moved payload). */
function projectContextStitch(
  row: StitchRow,
  callerHandId: string | null,
  marks: Map<string, HandMark>,
): Stitch {
  return {
    id: row.id,
    threadId: row.thread_id,
    parentStitchId: row.parent_stitch_id,
    hand: row.hand_id,
    signature: row.signature as Signature,
    penName: row.display_pen_name,
    isMine: callerHandId !== null && row.hand_id === callerHandId,
    handMark:
      row.signature === "named" && row.hand_mark_id !== null
        ? (marks.get(row.hand_mark_id) ?? null)
        : null,
    text: row.text,
    createdAt: isoMinute(row.created_at),
  };
}

/** Every stitch row of a thread in publish order, for strand verdicts. */
async function fetchThreadStitchRows(
  tx: TransactionSql,
  threadId: string,
): Promise<StitchRow[]> {
  return (await tx`
    select id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, hand_mark_id, text, word_count,
           grapheme_count, count_unit, created_at, hidden_at
    from stitches where thread_id = ${threadId} order by seq asc`) as unknown as StitchRow[];
}

/** parent stitch id -> child stitch ids, in publish order. */
function childrenByParentOf(rows: readonly StitchRow[]): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parent_stitch_id !== null) {
      const list = children.get(row.parent_stitch_id) ?? [];
      list.push(row.id);
      children.set(row.parent_stitch_id, list);
    }
  }
  return children;
}

/** The row path from the opening to `endId`, opening first (plan 19 walk). */
function pathRowsOf(rows: readonly StitchRow[], endId: string): StitchRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const path: StitchRow[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(endId);
  while (cursor !== undefined && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    path.unshift(cursor);
    cursor =
      cursor.parent_stitch_id === null
        ? undefined
        : byId.get(cursor.parent_stitch_id);
  }
  return path;
}

/** Stored counted units along a path, per pool (word rows / char rows). */
function pathUnitsOf(path: readonly StitchRow[]): { word: number; char: number } {
  let word = 0;
  let char = 0;
  for (const row of path) {
    if (row.count_unit === "word") {
      word += row.word_count;
    } else {
      char += row.grapheme_count;
    }
  }
  return { word, char };
}

async function lookupMyHand(
  tx: TransactionSql,
  threadId: string,
): Promise<string | null> {
  const rows = (await tx`
    select restricted.my_hand(${threadId}) as hand_id`) as unknown as {
    hand_id: string | null;
  }[];
  return rows[0]?.hand_id ?? null;
}

type ReplayHit = { stitchId: string; threadId: string };

async function findReplay(
  tx: TransactionSql,
  clientMutationId: string,
): Promise<ReplayHit | null> {
  const rows = (await tx`
    select stitch_id, thread_id
    from restricted.find_stitch_by_mutation(${clientMutationId})`) as unknown as {
    stitch_id: string;
    thread_id: string;
  }[];
  const hit = rows[0];
  return hit === undefined ? null : { stitchId: hit.stitch_id, threadId: hit.thread_id };
}

// --- the publish transaction (steps 1-11 of plan 05) ----------------------

export type PublishParams = {
  mode: "open" | "stitch";
  threadId?: string;
  counted: Counted;
  text: string;
  signature: Signature;
  clientMutationId: string;
  /** Strands (plan 19): the stitch being continued; omitted continues the default strand's end. */
  afterStitchId?: string | null;
  /** Strands (plan 19): deliberate split — publish as a sibling continuation. */
  startStrand?: boolean;
  open?: {
    form: Form;
    title: string | null;
    lang: string;
    tags: string[];
    seedWord: string | null;
  };
};

export type PublishOutcome = {
  replay: boolean;
  mode: "open" | "stitch";
  threadId: string;
  stitch: Stitch;
  thread: Thread | null;
  autoKnotted: boolean;
  form: string;
  lang: string;
};

type LockedThread = {
  id: string;
  form: string;
  title: string | null;
  lang: string;
  opener_hand_id: string;
  stitch_count: number;
  word_count: number;
  char_count: number;
  knotted_at: Date | string | null;
  hidden_at: Date | string | null;
};

async function publishTx(
  deps: WriteDeps,
  params: PublishParams,
  nowPre: Date,
): Promise<PublishOutcome> {
  const truncated = truncateToMinute(nowPre);
  const truncatedIso = truncated.toISOString();
  const counted = params.counted;
  const unit: CountUnit = counted.unit;
  const storedWordCount = unit === "word" ? counted.units : 0;
  const storedGraphemeCount = unit === "word" ? counted.graphemes : counted.units;
  const addWord = unit === "word" ? counted.units : 0;
  const addChar = unit === "char" ? counted.units : 0;

  return runWriteTx(deps, async (tx) => {
    const userId = deps.writer.userId;
    let locked: LockedThread | null = null;
    let threadId: string;
    let prevStitchCount = 0;
    let prevWordCount = 0;
    let prevCharCount = 0;
    let openerHandId: string | null = null;
    // Strands (plan 19): filled by the step-3 verdicts in stitch mode.
    let parentStitchIdResolved: string | null = null;
    let strandRowsAll: StitchRow[] = [];
    let parentPathLength = 0;
    let pathWordUnits = 0;
    let pathCharUnits = 0;

    if (params.mode === "stitch") {
      threadId = params.threadId as string;
      // Step 1: serialise on the thread row.
      const rows = (await tx`
        select id, form, title, lang, opener_hand_id, stitch_count,
               word_count, char_count, knotted_at, hidden_at
        from threads where id = ${threadId} for update`) as unknown as LockedThread[];
      locked = rows[0] ?? null;
      if (locked === null) throw new StitchedError("not-found");
      if (locked.hidden_at !== null) throw new StitchedError("not-allowed");
      prevStitchCount = locked.stitch_count;
      prevWordCount = locked.word_count;
      prevCharCount = locked.char_count;
      openerHandId = locked.opener_hand_id;
    } else {
      threadId = randomUUID();
    }

    // Step 2: replay lookup before any check that could reject the
    // caller's own first attempt.
    const replay = await findReplay(tx, params.clientMutationId);
    if (replay !== null) {
      const stitch = await buildStitchInTx(tx, replay.stitchId);
      const thread =
        params.mode === "open"
          ? await buildThreadInTx(tx, deps, replay.threadId, stitch.hand)
          : null;
      return {
        replay: true,
        mode: params.mode,
        threadId: replay.threadId,
        stitch,
        thread,
        autoKnotted: false,
        form: locked?.form ?? params.open?.form ?? stitch.threadId,
        lang: locked?.lang ?? params.open?.lang ?? "",
      } satisfies PublishOutcome;
    }

    // Step 3 (existing threads): strand verdicts against public rows
    // in D-52 publish order (plan 19 steps 3-8, mirroring the sim):
    // signature lock, parent resolution, collision, targeted gates
    // along the parent path, split limits, then word room. The
    // spool is spend-checked here (domain order) and debited in
    // step 5 below; a refused verdict debits nothing.
    let callerHand: string | null = null;
    if (params.mode === "stitch" && locked !== null) {
      callerHand = await lookupMyHand(tx, threadId);
      let myCount = 0;
      if (callerHand !== null) {
        const mineRows = (await tx`
          select signature from stitches
          where thread_id = ${threadId} and hand_id = ${callerHand}
          order by seq asc`) as unknown as { signature: string }[];
        myCount = mineRows.length;
        if (myCount > 0 && mineRows[0]?.signature !== params.signature) {
          throw new StitchedError("not-allowed");
        }
      }
      strandRowsAll = await fetchThreadStitchRows(tx, threadId);
      const childrenByParent = childrenByParentOf(strandRowsAll);
      const explicitAfter =
        params.afterStitchId !== undefined && params.afterStitchId !== null;
      let parentRow: StitchRow | undefined;
      if (explicitAfter) {
        parentRow = strandRowsAll.find((row) => row.id === params.afterStitchId);
        if (parentRow === undefined) throw new StitchedError("not-found");
      } else {
        parentRow = strandRowsAll[strandRowsAll.length - 1];
        if (parentRow === undefined) throw new StitchedError("not-found");
      }
      parentStitchIdResolved = parentRow.id;
      const parentChildren = childrenByParent.get(parentRow.id) ?? [];
      // Collision is never silent (rules section 2): the writer
      // continued a stitch that has since gained a continuation.
      // Payload: every visible descendant in publish order, no debit.
      if (explicitAfter && !params.startStrand && parentChildren.length > 0) {
        const below = new Set<string>();
        const stack = [...parentChildren];
        while (stack.length > 0) {
          const id = stack.pop();
          if (id === undefined || below.has(id)) continue;
          below.add(id);
          stack.push(...(childrenByParent.get(id) ?? []));
        }
        const descendantRows = strandRowsAll.filter(
          (row) => below.has(row.id) && row.hidden_at === null,
        );
        const pinIds = descendantRows
          .filter((row) => row.signature === "named" && row.hand_mark_id !== null)
          .map((row) => row.hand_mark_id as string);
        const payloadMarks = await fetchHandMarksById(tx, pinIds);
        throw new StitchedError("thread-moved", "thread-moved", {
          newStitches: descendantRows.map((row) =>
            projectContextStitch(row, callerHand, payloadMarks),
          ),
        });
      }
      // Targeted gates along the parent path (domain canAddStitch order).
      if (locked.knotted_at !== null) {
        throw new StitchedError("knotted");
      }
      if (parentChildren.length === 0) {
        const knottedEnds = await fetchKnottedEndsByThreadIds(tx, [threadId]);
        if ((knottedEnds.get(threadId) ?? []).includes(parentRow.id)) {
          throw new StitchedError("knotted");
        }
      }
      const parentPath = pathRowsOf(strandRowsAll, parentRow.id);
      const units = pathUnitsOf(parentPath);
      parentPathLength = parentPath.length;
      pathWordUnits = units.word;
      pathCharUnits = units.char;
      if (
        parentPath.length >= THREAD_MAX_STITCHES ||
        units.word >= LIMITS.word.thread ||
        units.char >= LIMITS.char.thread
      ) {
        throw new StitchedError("knotted");
      }
      if (callerHand !== null && parentRow.hand_id === callerHand) {
        throw new StitchedError("twice-in-row");
      }
      if (myCount >= 2) throw new StitchedError("max-per-hand");
      const tzPreRows = (await tx`
        select restricted.my_timezone() as tz`) as unknown as { tz: string | null }[];
      const tzPre = tzPreRows[0]?.tz ?? null;
      if (tzPre !== null) {
        const localDatePre = localDateInTimezone(nowPre, tzPre);
        const spoolPre = (await tx`
          select units_used from daily_spool
          where user_id = ${userId} and local_date = ${localDatePre}::date
            and unit = ${unit} limit 1`) as unknown as { units_used: number }[];
        const usedPre = spoolPre[0]?.units_used ?? 0;
        if (usedPre + counted.units > LIMITS[unit].spool) {
          throw new StitchedError("no-words");
        }
      }
      // Split limits (rules section 3), in publish order.
      if (parentChildren.length >= MAX_CONTINUATIONS_PER_STITCH) {
        throw new StitchedError("continuation-limit");
      }
      const endCount = strandRowsAll.filter(
        (row) => (childrenByParent.get(row.id) ?? []).length === 0,
      ).length;
      if (parentChildren.length > 0 && endCount >= MAX_STRANDS_PER_THREAD) {
        throw new StitchedError("strand-limit");
      }
      // Word room along the target path (the existing room term,
      // swapped from the whole thread to the path). The verdict is
      // `thread-full`, the ST0 contract's word-room code — the same
      // answer the simulator gives (integration round: the server's
      // older `too-long` here diverged from sim and contract alike).
      if (
        (unit === "word" && units.word + addWord > LIMITS.word.thread) ||
        (unit === "char" && units.char + addChar > LIMITS.char.thread)
      ) {
        throw new StitchedError("thread-full");
      }
    }

    // Open mode: the thread row must exist before its hand can.
    if (params.mode === "open" && params.open !== undefined) {
      await tx`
        insert into threads
          (id, form, title, lang, seed_word, opener_hand_id, stitch_count,
           word_count, char_count, keep_count, bucket, last_stitch_at, created_at)
        values (${threadId}, ${params.open.form}, ${params.open.title},
                ${params.open.lang}, ${params.open.seedWord}, ${randomUUID()},
                0, 0, 0, 0, 'just-opened',
                ${truncatedIso}::timestamptz, ${truncatedIso}::timestamptz)`;
      for (const [index, tag] of params.open.tags.entries()) {
        await tx`insert into tags (name) values (${tag}) on conflict do nothing`;
        await tx`
          insert into thread_tags (thread_id, tag_id, position)
          values (${threadId}, ${tag}, ${index})`;
      }
    }

    // Step 4: publish-only hand creation (first_seq derives from the
    // locked stitch count inside the definer).
    const handRows = (await tx`
      select restricted.get_or_create_hand(${threadId}) as hand_id`) as unknown as {
      hand_id: string;
    }[];
    callerHand = handRows[0]?.hand_id ?? null;
    if (callerHand === null) throw new StitchedError("unknown");

    // In-tx status re-read (step 6's guard, taken before the spool
    // debit): a writer banned mid-session rejects inside the
    // transaction, never on the cookie cache alone.
    const profileRows = (await tx`
      select status, pen_name, current_hand_mark_id
      from writer_profiles where user_id = ${userId} limit 1`) as unknown as {
      status: string;
      pen_name: string | null;
      current_hand_mark_id: string | null;
    }[];
    const profile = profileRows[0];
    if (profile === undefined || profile.status !== "active") {
      throw new StitchedError("not-allowed");
    }
    const penName = profile.pen_name;
    if (params.signature === "named" && penName === null) {
      throw new StitchedError("not-allowed");
    }

    // Step 5: spool — writer-local date from the stored timezone via
    // my_timezone(), using the pre-truncation instant. The timezone
    // value stays inside this transaction.
    const tzRows = (await tx`
      select restricted.my_timezone() as tz`) as unknown as { tz: string | null }[];
    const timezone = tzRows[0]?.tz ?? null;
    if (timezone === null) throw new StitchedError("unknown");
    const localDate = localDateInTimezone(nowPre, timezone);
    const spoolLimit = LIMITS[unit].spool;
    const spoolRows = await tx`
      insert into daily_spool (user_id, local_date, unit, units_used)
      values (${userId}, ${localDate}::date, ${unit}, ${counted.units})
      on conflict (user_id, local_date, unit) do update
        set units_used = daily_spool.units_used + excluded.units_used
        where daily_spool.units_used + excluded.units_used <= ${spoolLimit}
      returning units_used`;
    if (spoolRows.length === 0) throw new SpoolExhaustedError();
    await rateLimitRecord("publish-writer", userId, tx as unknown as Sql);
    if (params.mode === "open") {
      await rateLimitRecord("thread-open-writer", userId, tx as unknown as Sql);
    }

    // First named stitch by this writer in this thread (step 9) is
    // read before our own row lands.
    let isFirstNamed = false;
    if (params.signature === "named" && penName !== null) {
      const prior = (await tx`
        select 1 as found from stitches
        where thread_id = ${threadId} and display_pen_name = ${penName}
        limit 1`) as unknown as { found: number }[];
      isFirstNamed = prior.length === 0;
    }

    // Step 6: the stitch row.
    const seq = prevStitchCount + 1;
    const stitchId = randomUUID();
    const displayPenName = params.signature === "named" ? penName : null;
    const handMarkId =
      params.signature === "named" ? profile.current_hand_mark_id : null;
    await tx`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count,
         grapheme_count, count_unit, created_at)
      values (${stitchId}, ${threadId}, ${callerHand},
              ${parentStitchIdResolved}, ${seq},
              ${params.signature}, ${displayPenName}, ${handMarkId},
              ${params.text}, ${storedWordCount}, ${storedGraphemeCount},
              ${unit}, ${truncatedIso}::timestamptz)`;

    // Step 7: the restricted author link. A false here means a
    // concurrent winner committed the same mutation id; roll back
    // and let runPublish re-run the lookup.
    const linkRows = (await tx`
      select restricted.insert_author_link(${stitchId}, ${params.clientMutationId}) as ok`) as unknown as {
      ok: boolean;
    }[];
    if (linkRows[0]?.ok !== true) throw new ReplayConflictError();

    // Step 8: thread counters, bucket, opener, per-strand auto-knot.
    // Counters stay whole-thread totals; the cap reads the new path
    // (plan 19 step 10). A strand at cap knots alone; the thread
    // knots when every current end has a strand_knots row (knot rows
    // only land on ends, and a knotted end never gains a child, so
    // count equality under the thread lock is exact).
    const newWordCount = prevWordCount + addWord;
    const newCharCount = prevCharCount + addChar;
    let autoKnotted = false;
    if (params.mode === "stitch" && parentStitchIdResolved !== null) {
      const atCap =
        parentPathLength + 1 >= THREAD_MAX_STITCHES ||
        pathWordUnits + addWord >= LIMITS.word.thread ||
        pathCharUnits + addChar >= LIMITS.char.thread;
      if (atCap) {
        await tx`
          insert into strand_knots (thread_id, end_stitch_id, knotted_at)
          values (${threadId}, ${stitchId}, ${truncatedIso}::timestamptz)
          on conflict do nothing`;
      }
      const knotRows = (await tx`
        select end_stitch_id from strand_knots
        where thread_id = ${threadId}`) as unknown as { end_stitch_id: string }[];
      const knotSet = new Set(knotRows.map((row) => row.end_stitch_id));
      const childrenBefore = childrenByParentOf(strandRowsAll);
      const endsAfter = strandRowsAll
        .filter(
          (row) =>
            row.id !== parentStitchIdResolved &&
            (childrenBefore.get(row.id) ?? []).length === 0,
        )
        .map((row) => row.id);
      endsAfter.push(stitchId);
      autoKnotted =
        endsAfter.length > 0 && endsAfter.every((id) => knotSet.has(id));
    }
    const resolvedOpener = params.mode === "open" ? callerHand : (openerHandId as string);
    await tx`
      update threads
      set stitch_count = ${seq},
          word_count = ${newWordCount},
          char_count = ${newCharCount},
          last_stitch_at = ${truncatedIso}::timestamptz,
          bucket = ${openBucketForCount(seq)},
          rank_dirty = true,
          opener_hand_id = ${resolvedOpener},
          knotted_at = ${autoKnotted ? truncatedIso : null}::timestamptz
      where id = ${threadId}`;

    // Step 9: author rows.
    await tx`
      update writer_profiles
      set last_signature = ${params.signature},
          threads_stitched = threads_stitched + ${isFirstNamed ? 1 : 0}
      where user_id = ${userId}`;
    await tx`
      insert into read_markers (user_id, thread_id, last_stitch_id, seq)
      values (${userId}, ${threadId}, ${stitchId}, ${seq})
      on conflict (user_id, thread_id) do update
        set last_stitch_id = excluded.last_stitch_id, seq = excluded.seq`;

    // Step 10: fan-out inside SQL, then the same-tx quote stamp.
    const handRowsInOrder = (await tx`
      select hand_id from stitches
      where thread_id = ${threadId} order by seq asc`) as unknown as {
      hand_id: string;
    }[];
    const colorSeq =
      colorSeqForHand(
        handRowsInOrder.map((row) => row.hand_id),
        callerHand,
      ) ?? 1;
    await tx`
      select restricted.fanout_stitch_notifications(
        ${threadId}, 'stitched', ${stitchId}, ${callerHand}, ${colorSeq}) as inserted`;
    const title = locked?.title ?? params.open?.title ?? null;
    let openingText = params.text;
    if (title === null && params.mode === "stitch") {
      const openingRows = (await tx`
        select text from stitches
        where thread_id = ${threadId} and seq = 1 limit 1`) as unknown as {
        text: string;
      }[];
      openingText = openingRows[0]?.text ?? params.text;
    }
    const label = threadLabel(title, openingText);
    await tx`
      update notifications
      set stitch_lead = ${quoteLead(params.text, 6).text}, thread_label = ${label}
      where stitch_id = ${stitchId} and kind = 'stitched'`;
    if (autoKnotted) {
      await tx`
        select restricted.fanout_stitch_notifications(
          ${threadId}, 'knotted', null, null, null) as inserted`;
      await tx`
        update notifications set thread_label = ${label}
        where thread_id = ${threadId} and kind = 'knotted'`;
    }

    // Return projection from the rows just written.
    let handMark: HandMark | null = null;
    if (handMarkId !== null) {
      const marks = await fetchHandMarksById(tx, [handMarkId]);
      handMark = marks.get(handMarkId) ?? null;
    }
    // Strands (plan 19): the resolved parent (null on an opening).
    const parentStitchId = parentStitchIdResolved;
    const stitch: Stitch = {
      id: stitchId,
      threadId,
      parentStitchId,
      hand: callerHand,
      signature: params.signature,
      penName: displayPenName,
      isMine: true,
      handMark,
      text: params.text,
      createdAt: truncated.toISOString(),
    };
    const thread =
      params.mode === "open"
        ? await buildThreadInTx(tx, deps, threadId, callerHand)
        : null;
    return {
      replay: false,
      mode: params.mode,
      threadId,
      stitch,
      thread,
      autoKnotted,
      form: locked?.form ?? params.open?.form ?? "",
      lang: locked?.lang ?? params.open?.lang ?? "",
    } satisfies PublishOutcome;
  });
}

/**
 * Publish with the concurrent-duplicate race handled: a lost
 * author-link race rolls back and re-runs the replay lookup in a
 * fresh transaction, returning the winner's rows.
 */
export async function runPublish(
  deps: WriteDeps,
  params: PublishParams,
  nowPre: Date,
): Promise<PublishOutcome> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await publishTx(deps, params, nowPre);
    } catch (error) {
      if (!(error instanceof ReplayConflictError)) throw error;
      const replayed = await runWriteTx(deps, async (tx) => {
        const hit = await findReplay(tx, params.clientMutationId);
        if (hit === null) return null;
        const stitch = await buildStitchInTx(tx, hit.stitchId);
        const thread =
          params.mode === "open"
            ? await buildThreadInTx(tx, deps, hit.threadId, stitch.hand)
            : null;
        const threadRows = (await tx`
          select form, lang from threads where id = ${hit.threadId} limit 1`) as unknown as {
          form: string;
          lang: string;
        }[];
        return {
          replay: true,
          mode: params.mode,
          threadId: hit.threadId,
          stitch,
          thread,
          autoKnotted: false,
          form: threadRows[0]?.form ?? params.open?.form ?? "",
          lang: threadRows[0]?.lang ?? params.open?.lang ?? "",
        } satisfies PublishOutcome;
      });
      if (replayed !== null) return replayed;
      // The winner rolled back instead; publish afresh.
    }
  }
  throw new ReplayConflictError();
}

/** Post-commit duties for a real publish: invalidation, then events. */
export async function postPublish(
  deps: WriteDeps,
  route: string,
  outcome: PublishOutcome,
  signature: Signature,
  units: number,
): Promise<void> {
  if (outcome.replay) return;
  const invalidate = deps.invalidateThreads ?? defaultInvalidateThreads;
  await emitPostCommit(route, () => {
    invalidate([outcome.threadId]);
  });
  await emitPostCommit(route, async () => {
    const track = deps.trackAggregate ?? trackAggregateFn;
    const options = { secGpc: deps.secGpc };
    if (outcome.mode === "open") {
      await track("thread_opened", { form: outcome.form, lang: outcome.lang }, options);
    }
    await track(
      "stitch_published",
      {
        signature,
        form: outcome.form,
        lang: outcome.lang,
        count_bucket: countBucket(units),
      },
      options,
    );
    if (outcome.autoKnotted) {
      await track("thread_knotted", { auto: true }, options);
    }
  });
}

export type AddStitchInput = {
  threadId: string;
  text: string;
  signature: Signature;
  clientMutationId: string;
  // Strands (plan 19): the stitch being continued and the deliberate
  // split flag; the publish transaction verdicts on them (D-52 order).
  afterStitchId?: string | null;
  startStrand?: boolean;
};

/** addStitch core: burst + daily allow, text rules, publish tx. */
export async function addStitchCore(
  input: AddStitchInput,
  deps: WriteDeps,
): Promise<Stitch> {
  const route = "add-stitch";
  try {
    await recordBurstAttempt(deps, "publish-burst");
    await checkDailyAllow(deps, "publish-writer");
    const signature = validateSignature(input.signature);
    const counted = validatePublishText(input.text);
    const nowPre = deps.now ?? new Date();
    const outcome = await runPublish(
      deps,
      {
        mode: "stitch",
        threadId: input.threadId,
        counted,
        text: input.text,
        signature,
        clientMutationId: input.clientMutationId,
        afterStitchId: input.afterStitchId ?? null,
        startStrand: input.startStrand === true,
      },
      nowPre,
    );
    await postPublish(deps, route, outcome, signature, counted.units);
    return outcome.stitch;
  } catch (error) {
    throw asStitchedError(error, route);
  }
}


