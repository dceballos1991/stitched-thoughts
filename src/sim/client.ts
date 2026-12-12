// Fake in-memory StitchedClient for local testing. Deleted with src/sim one day.
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import type { ClientState, Form, HandId, HandMark, Me, Notification, Signature, Stitch, Thread } from "@/domain/types";
import {
  MAX_STITCHES_PER_HAND,
  STITCH_MAX_WORDS,
  THREAD_MAX_WORDS,
  TITLE_MAX_WORDS,
  canAddStitch,
  canInvite,
  canKnot,
  countWords,
  isFull,
  localDate,
  threadWords,
  validatePenName,
  wordsLeftToday,
} from "@/domain/rules";
import { fakeHandMarkFor } from "./fake-marks";
import { SEED_THREADS } from "./seed/threads";
import { WRITERS } from "./seed/writers";
import { SEED_WORDS } from "./seed/seeds";
import { INCOMING, OPENINGS } from "./seed/incoming";

export const SIM_STORAGE_KEY = "st-sim-v4";

export type SimClient = StitchedClient & {
  hydrate(): void;
  dispose(): void;
  reset(): void;
  signInRandom(): Promise<void>;
  setAutoActivity(on: boolean): void;
  isAutoActivityOn(): boolean;
  stitchLatestMineNow(): boolean;
  inviteMeNow(): boolean;
  newThreadArrivesNow(): boolean;
  knotRandomOpenThreadImIn(): boolean;
  giveWritingHistory(): void;
  skipToTomorrow(): void;
  skipDayWithoutWriting(): void;
  refillSpool(): void;
};

/**
 * Pen names for the tester who signs in from the simulator panel.
 * Deliberately separate from WRITERS: a tester name must never match a seed
 * author, or the tester's snapshot would claim that author's seed stitches
 * as their own. client.test.ts guards the two lists staying disjoint.
 */
export const TESTER_PEN_NAMES: string[] = [
  "aster vale",
  "nell harbor",
  "tova lindqvist",
  "emmett rowe",
  "sana iqbal",
  "felix arden",
  "louisa penn",
  "karim haddad",
  "ines duarte",
  "walter brook",
  "mina castellan",
  "oscar bevins",
  "greta solberg",
  "hugh marlow",
  "adia mensah",
  "silas crowther",
  "nora quill",
  "ben armitage",
  "clara vinter",
  "joanna reef",
];

export function randomPenName(except?: string | null): string {
  const pool = TESTER_PEN_NAMES.filter((name) => name !== except);
  const list = pool.length > 0 ? pool : TESTER_PEN_NAMES;
  return list[Math.floor(Math.random() * list.length)] ?? TESTER_PEN_NAMES[0] ?? "quiet_writer";
}

// ---------- internal state: stitches carry their owning pen name ----------

type InternalStitch = Stitch & { ownerPenName?: string | null };
type InternalThread = Omit<Thread, "stitches"> & { stitches: InternalStitch[] };
type InternalState = Omit<ClientState, "threads"> & { threads: InternalThread[] };

type Identity = { me: Me; notifications: Notification[]; day: string };

type SentInvite = { threadId: string; penName: string; invitedBy: string; at: string };

type StoredSim = {
  version: 4;
  state: InternalState;
  seq: number;
  dayOffsetDays: number;
  autoActivity: boolean;
  identities: Record<string, Identity>;
  openingsIndex: number;
  invites: SentInvite[];
};

const BLOCK_MESSAGES: Record<string, string> = {
  "signed-out": "signed out",
  knotted: "thread is knotted",
  "twice-in-row": "cannot add a stitch twice in a row",
  "max-per-hand": "already two stitches by this hand in this thread",
  "no-words": "no words left today",
};

const FORMS: Form[] = ["story", "poem", "lyric", "fragment"];

// ---------- date helpers (local calendar days) ----------

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function minuteKey(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${formatLocalDate(date)}T${hh}:${mm}`;
}

function shiftLocalDate(dateStr: string, deltaDays: number): string {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return formatLocalDate(new Date(year, month - 1, day + deltaDays));
}

function seedForDate(date: Date): string {
  if (SEED_WORDS.length === 0) return "";
  const dayIndex = Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000,
  );
  const index = ((dayIndex % SEED_WORDS.length) + SEED_WORDS.length) % SEED_WORDS.length;
  return SEED_WORDS[index] ?? "";
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Snapshot threads hide ownership and derive isMine for the signed-in
 * identity. Anonymous stitches never carry a hand mark in a snapshot —
 * not even a field — whatever internal state (or crafted storage) holds.
 */
function toSnapshot(internal: InternalState): ClientState {
  const me = internal.me;
  return {
    ready: internal.ready,
    me: me === null ? null : clone(me),
    threads: internal.threads.map((thread) => ({
      id: thread.id,
      form: thread.form,
      title: thread.title,
      seed: thread.seed,
      createdAt: thread.createdAt,
      knottedAt: thread.knottedAt,
      stitches: thread.stitches.map((stitch) => {
        const base = {
          id: stitch.id,
          threadId: stitch.threadId,
          hand: stitch.hand,
          signature: stitch.signature,
          penName: stitch.penName,
          isMine: me !== null && stitch.ownerPenName === me.penName,
          text: stitch.text,
          createdAt: stitch.createdAt,
        };
        if (stitch.signature === "anonymous") {
          return base;
        }
        return {
          ...base,
          handMark: stitch.handMark ? clone(stitch.handMark) : null,
        };
      }),
    })),
    notifications: clone(internal.notifications),
    seed: internal.seed,
    now: internal.now,
  };
}

// ---------- seed state ----------

function buildSeedState(now: Date): InternalState {
  const threads: InternalThread[] = SEED_THREADS.map((seedThread, threadIndex) => {
    const threadId = `seed-thread-${threadIndex + 1}`;
    const handByWriter = new Map<string, HandId>();
    let handSeq = 0;
    let cursor = now.getTime() - seedThread.openedHoursAgo * 3_600_000;
    const stitches: InternalStitch[] = seedThread.stitches.map((seedStitch, stitchIndex) => {
      cursor += seedStitch.minutesAfterPrevious * 60_000;
      let hand = handByWriter.get(seedStitch.by);
      if (hand === undefined) {
        handSeq += 1;
        hand = `hand-seed-${threadIndex + 1}-${handSeq}`;
        handByWriter.set(seedStitch.by, hand);
      }
      const signature: Signature = seedStitch.anonymous ? "anonymous" : "named";
      const fakeMark = signature === "named" ? fakeHandMarkFor(seedStitch.by) : null;
      return {
        id: `stitch-seed-${threadIndex + 1}-${stitchIndex + 1}`,
        threadId,
        hand,
        signature,
        penName: seedStitch.anonymous ? null : seedStitch.by,
        isMine: false,
        handMark: fakeMark ? clone(fakeMark) : undefined,
        ownerPenName: seedStitch.by,
        text: seedStitch.text,
        createdAt: new Date(cursor).toISOString(),
      };
    });
    const thread: InternalThread = {
      id: threadId,
      form: seedThread.form,
      title: seedThread.title,
      seed: null,
      createdAt: stitches[0]?.createdAt ?? now.toISOString(),
      knottedAt: null,
      stitches,
    };
    if (seedThread.knotted || isFull(thread)) {
      thread.knottedAt = stitches[stitches.length - 1]?.createdAt ?? thread.createdAt;
    }
    return thread;
  });
  // Today's seed strip is never empty: the first three open seed threads and
  // the first knotted one belong to today's seed word at build time.
  const todaySeed = seedForDate(now);
  let openSeedCount = 0;
  let knottedSeedAssigned = false;
  for (const thread of threads) {
    if (thread.knottedAt === null && !isFull(thread) && openSeedCount < 3) {
      thread.seed = todaySeed;
      openSeedCount += 1;
    } else if (thread.knottedAt !== null && !knottedSeedAssigned) {
      thread.seed = todaySeed;
      knottedSeedAssigned = true;
    }
  }
  return {
    ready: false,
    me: null,
    threads,
    notifications: [],
    seed: todaySeed,
    now: now.toISOString(),
  };
}

// Fixed epoch for the server snapshot, so server and first client render agree.
const SERVER_EPOCH = new Date(2026, 0, 15, 12, 0, 0);
let serverInternal: InternalState | null = null;
let serverSnapshot: ClientState | null = null;
function getServerInternal(): InternalState {
  if (serverInternal === null) {
    serverInternal = buildSeedState(SERVER_EPOCH);
  }
  return serverInternal;
}
function getServerState(): ClientState {
  if (serverSnapshot === null) {
    serverSnapshot = toSnapshot(getServerInternal());
  }
  return serverSnapshot;
}

// ---------- persisted shape validation ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Light shape check for a hand mark arriving from storage (ours or crafted). */
function isHandMarkShape(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.width === "number" &&
    typeof value.height === "number" &&
    Array.isArray(value.strokes)
  );
}

// ---------- hand mark validation ----------

const HAND_MARK_MAX_STROKES = 6;
const HAND_MARK_MAX_SERIALIZED_BYTES = 12 * 1024;
const HAND_MARK_MIN_WIDTH = 10;
const HAND_MARK_MIN_HEIGHT = 5;
const HAND_MARK_MAX_SIDE = 2000;
const HAND_MARK_MAX_ASPECT = 20;

/**
 * A drawn hand mark must be a sensible, bounded drawing: at most six
 * outline strokes inside a sane box, at most 12 KB serialised. Anything
 * else is "not-allowed" — clearing (null) is always allowed.
 */
function validateHandMarkInput(mark: Omit<HandMark, "id" | "createdAt">): void {
  const fail = (message: string): never => {
    throw new StitchedError("not-allowed", message);
  };
  if (!isRecord(mark)) fail("hand mark must be an object");
  const { width, height, strokes } = mark;
  if (
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    width < HAND_MARK_MIN_WIDTH ||
    width > HAND_MARK_MAX_SIDE
  ) {
    fail("hand mark box width is out of range");
  }
  if (
    typeof height !== "number" ||
    !Number.isFinite(height) ||
    height < HAND_MARK_MIN_HEIGHT ||
    height > HAND_MARK_MAX_SIDE
  ) {
    fail("hand mark box height is out of range");
  }
  if (width / height > HAND_MARK_MAX_ASPECT || height / width > HAND_MARK_MAX_ASPECT) {
    fail("hand mark box shape is out of range");
  }
  if (!Array.isArray(strokes) || strokes.length < 1 || strokes.length > HAND_MARK_MAX_STROKES) {
    fail(`a hand mark has between 1 and ${HAND_MARK_MAX_STROKES} strokes`);
  }
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length < 6 || stroke.length % 2 !== 0) {
      fail("each hand mark stroke needs at least three outline points");
    }
    for (let i = 0; i < stroke.length; i += 1) {
      const value = stroke[i];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail("hand mark points must be finite numbers");
      }
      const limit = i % 2 === 0 ? width : height;
      if (value < -0.05 || value > limit + 0.05) {
        fail("hand mark points must lie inside its box");
      }
    }
  }
  let serializedBytes: number;
  try {
    serializedBytes = new TextEncoder().encode(JSON.stringify(mark)).length;
  } catch {
    return fail("hand mark cannot be serialised");
  }
  if (serializedBytes > HAND_MARK_MAX_SERIALIZED_BYTES) {
    fail("hand mark is too large");
  }
}

function isValidState(value: unknown): value is InternalState {
  if (!isRecord(value)) return false;
  if (typeof value.now !== "string" || typeof value.ready !== "boolean") return false;
  if (!Array.isArray(value.notifications) || !Array.isArray(value.threads)) return false;
  const me = value.me;
  if (me !== null) {
    if (!isRecord(me) || typeof me.penName !== "string") return false;
    if (!Array.isArray(me.keptDates) || !Array.isArray(me.blockedHands)) return false;
    if (!Array.isArray(me.following) || !Array.isArray(me.keeps)) return false;
    if (me.handMark !== undefined && me.handMark !== null && !isHandMarkShape(me.handMark)) {
      return false;
    }
  }
  for (const thread of value.threads) {
    if (!isRecord(thread) || !Array.isArray(thread.stitches)) return false;
    if (thread.seed !== null && typeof thread.seed !== "string") return false;
    for (const stitch of thread.stitches) {
      if (!isRecord(stitch)) return false;
      if (typeof stitch.id !== "string" || typeof stitch.hand !== "string") return false;
      if (typeof stitch.text !== "string") return false;
      if (
        stitch.handMark !== undefined &&
        stitch.handMark !== null &&
        !isHandMarkShape(stitch.handMark)
      ) {
        return false;
      }
    }
  }
  return true;
}

export function createSimClient(): SimClient {
  let state: InternalState = clone(getServerInternal());
  let snapshot: ClientState = getServerState();
  let seq = 1;
  let dayOffsetDays = 0;
  let autoActivity = true;
  let hydrated = false;
  let identities: Record<string, Identity> = {};
  let openingsIndex = 0;
  let sentInvites: SentInvite[] = [];

  const listeners = new Set<() => void>();
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let ambientTimer: ReturnType<typeof setTimeout> | null = null;
  let inviteTimer: ReturnType<typeof setTimeout> | null = null;
  const replyTimers = new Set<ReturnType<typeof setTimeout>>();

  function nextSeq(): number {
    const value = seq;
    seq += 1;
    return value;
  }

  function nowDate(): Date {
    const date = new Date();
    date.setDate(date.getDate() + dayOffsetDays);
    return date;
  }

  function todayString(): string {
    return formatLocalDate(nowDate());
  }

  function applyNow(target: InternalState): boolean {
    const current = nowDate();
    const previousDate = localDate(target.now);
    const currentDate = formatLocalDate(current);
    target.now = current.toISOString();
    target.seed = seedForDate(current);
    if (previousDate !== currentDate && target.me !== null) {
      target.me.wordsUsedToday = 0;
    }
    return previousDate !== currentDate;
  }

  function freshDraft(): InternalState {
    const draft = clone(state);
    applyNow(draft);
    return draft;
  }

  function persist(): void {
    try {
      const stored: StoredSim = {
        version: 4,
        state,
        seq,
        dayOffsetDays,
        autoActivity,
        identities,
        openingsIndex,
        invites: sentInvites,
      };
      globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // storage unavailable (private mode, tests): the sim stays in memory
    }
  }

  function loadPersisted(): StoredSim | null {
    try {
      const raw = globalThis.localStorage?.getItem(SIM_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredSim>;
      if (parsed.version !== 4 || !isValidState(parsed.state)) {
        return null;
      }
      const invites = Array.isArray(parsed.invites)
        ? parsed.invites.filter(
            (entry): entry is SentInvite =>
              isRecord(entry) &&
              typeof entry.threadId === "string" &&
              typeof entry.penName === "string" &&
              typeof entry.invitedBy === "string" &&
              typeof entry.at === "string",
          )
        : [];
      return {
        version: 4,
        state: parsed.state,
        seq: typeof parsed.seq === "number" ? parsed.seq : 10_000,
        dayOffsetDays: typeof parsed.dayOffsetDays === "number" ? parsed.dayOffsetDays : 0,
        autoActivity: parsed.autoActivity !== false,
        identities: isRecord(parsed.identities) ? (parsed.identities as Record<string, Identity>) : {},
        openingsIndex: typeof parsed.openingsIndex === "number" ? parsed.openingsIndex : 0,
        invites,
      };
    } catch {
      return null;
    }
  }

  function commit(next: InternalState): void {
    state = next;
    snapshot = toSnapshot(state);
    persist();
    for (const listener of [...listeners]) listener();
  }

  function emit(): void {
    for (const listener of [...listeners]) listener();
  }

  function requireMe(target: InternalState): Me {
    if (target.me === null) throw new StitchedError("signed-out", "signed out");
    return target.me;
  }

  function findThread(target: InternalState, threadId: string): InternalThread {
    const thread = target.threads.find((entry) => entry.id === threadId);
    if (!thread) throw new StitchedError("not-found", "thread not found");
    return thread;
  }

  function snapshotThread(target: InternalState, thread: InternalThread): Thread {
    return toSnapshot({ ...target, threads: [thread] }).threads[0] as Thread;
  }

  function threadHasMine(thread: InternalThread, penName: string | null): boolean {
    return penName !== null && thread.stitches.some((stitch) => stitch.ownerPenName === penName);
  }

  function validateStitchWords(text: string, me: Me, thread: Thread | null): number {
    const words = countWords(text);
    if (words < 1) throw new StitchedError("empty", "a stitch is at least 1 word");
    if (words > STITCH_MAX_WORDS) {
      throw new StitchedError("too-long", `a stitch is at most ${STITCH_MAX_WORDS} words`);
    }
    if (thread !== null && words > THREAD_MAX_WORDS - threadWords(thread)) {
      throw new StitchedError("thread-full", "not enough words left in this thread");
    }
    if (words > wordsLeftToday(me)) {
      throw new StitchedError("no-words", "not enough words left today");
    }
    return words;
  }

  /**
   * The hand mark version a new stitch pins: the writer's current mark for
   * named stitches, nothing at all for anonymous ones — ever.
   */
  function pinnedMark(signature: Signature, mark: HandMark | null | undefined): HandMark | undefined {
    return signature === "named" && mark ? clone(mark) : undefined;
  }

  function recordPublish(me: Me, words: number, signature: Signature): void {
    me.wordsUsedToday += words;
    const today = todayString();
    if (!me.keptDates.includes(today)) {
      me.keptDates = [...me.keptDates, today].sort();
    }
    me.lastSignature = signature;
  }

  function pushNotification(
    target: InternalState,
    kind: Notification["kind"],
    threadId: string,
    penName: string | null,
  ): void {
    target.notifications = [
      ...target.notifications,
      {
        id: `notif-${nextSeq()}`,
        kind,
        threadId,
        penName,
        createdAt: target.now,
        read: false,
      },
    ];
  }

  /** No knotted notification for a knot I caused myself; actorPenName is the knotting hand. */
  function maybeNotifyKnotted(
    target: InternalState,
    thread: InternalThread,
    actorPenName: string | null,
  ): void {
    if (target.me === null) return;
    if (actorPenName !== null && actorPenName === target.me.penName) return;
    if (threadHasMine(thread, target.me.penName)) {
      pushNotification(target, "knotted", thread.id, null);
    }
  }

  // ---------- fake writers ----------

  function handOfWriter(thread: InternalThread, penName: string): HandId | null {
    for (const stitch of thread.stitches) {
      if (stitch.ownerPenName === penName) return stitch.hand;
    }
    return null;
  }

  function pickWriter(target: InternalState, thread: InternalThread): string | null {
    const last = thread.stitches[thread.stitches.length - 1];
    const myName = target.me?.penName ?? null;
    const candidates = WRITERS.map((writer) => writer.penName).filter((penName) => {
      if (penName === myName) return false;
      const hand = handOfWriter(thread, penName);
      if (hand !== null && last !== undefined && hand === last.hand) return false;
      if (last !== undefined && last.ownerPenName === penName) return false;
      if (hand !== null) {
        const count = thread.stitches.filter((stitch) => stitch.hand === hand).length;
        if (count >= MAX_STITCHES_PER_HAND) return false;
      }
      return true;
    });
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)] ?? null;
  }

  function pickIncomingText(thread: InternalThread): string | null {
    const pool = INCOMING.filter((entry) => entry.form === thread.form);
    if (pool.length === 0) return null;
    const used = new Set(thread.stitches.map((stitch) => stitch.text));
    const total = threadWords(thread);
    const fits = pool.filter(
      (entry) =>
        !used.has(entry.text) && total + countWords(entry.text) <= THREAD_MAX_WORDS,
    );
    if (fits.length === 0) return null;
    return fits[Math.floor(Math.random() * fits.length)]?.text ?? null;
  }

  function addFakeStitch(
    target: InternalState,
    thread: InternalThread,
    forcedPenName?: string,
  ): boolean {
    if (thread.knottedAt !== null || isFull(thread)) return false;
    let penName: string | null;
    if (forcedPenName !== undefined) {
      // An invited writer stitches only under the same rules as any hand:
      // never twice in a row, and at most two stitches in the thread.
      const last = thread.stitches[thread.stitches.length - 1];
      if (last !== undefined && last.ownerPenName === forcedPenName) return false;
      const forcedHand = handOfWriter(thread, forcedPenName);
      if (forcedHand !== null && last !== undefined && forcedHand === last.hand) return false;
      if (
        forcedHand !== null &&
        thread.stitches.filter((stitch) => stitch.hand === forcedHand).length >=
          MAX_STITCHES_PER_HAND
      ) {
        return false;
      }
      if (target.me !== null && target.me.penName === forcedPenName) return false;
      penName = forcedPenName;
    } else {
      penName = pickWriter(target, thread);
    }
    if (penName === null) return false;
    const text = pickIncomingText(thread);
    if (text === null) return false;
    let hand = handOfWriter(thread, penName);
    let signature: Signature | null = null;
    if (hand !== null) {
      signature =
        thread.stitches.find((stitch) => stitch.hand === hand)?.signature ?? null;
    }
    if (hand === null) {
      hand = `hand-${nextSeq()}`;
    }
    if (signature === null) {
      signature = Math.random() < 0.6 ? "named" : "anonymous";
    }
    const stitch: InternalStitch = {
      id: `stitch-${nextSeq()}`,
      threadId: thread.id,
      hand,
      signature,
      penName: signature === "named" ? penName : null,
      isMine: false,
      handMark: pinnedMark(signature, fakeHandMarkFor(penName)),
      ownerPenName: penName,
      text,
      createdAt: target.now,
    };
    thread.stitches.push(stitch);
    if (target.me !== null && threadHasMine(thread, target.me.penName)) {
      pushNotification(target, "stitched", thread.id, stitch.penName);
    }
    if (isFull(thread)) {
      thread.knottedAt = target.now;
      maybeNotifyKnotted(target, thread, penName);
    }
    return true;
  }

  function addNewThread(target: InternalState): boolean {
    if (OPENINGS.length === 0) return false;
    const opening = OPENINGS[openingsIndex % OPENINGS.length];
    openingsIndex += 1;
    if (!opening) return false;
    const pool = WRITERS.map((writer) => writer.penName).filter(
      (penName) => target.me === null || penName !== target.me.penName,
    );
    if (pool.length === 0) return false;
    const penName = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
    const threadId = `thread-${nextSeq()}`;
    const hand = `hand-${nextSeq()}`;
    const signature: Signature = Math.random() < 0.6 ? "named" : "anonymous";
    target.threads.push({
      id: threadId,
      form: opening.form,
      title: opening.title,
      seed: null,
      createdAt: target.now,
      knottedAt: null,
      stitches: [
        {
          id: `stitch-${nextSeq()}`,
          threadId,
          hand,
          signature,
          penName: signature === "named" ? penName : null,
          isMine: false,
          handMark: pinnedMark(signature, fakeHandMarkFor(penName)),
          ownerPenName: penName,
          text: opening.text,
          createdAt: target.now,
        },
      ],
    });
    return true;
  }

  // ---------- timers ----------

  function clearAmbient(): void {
    if (ambientTimer !== null) {
      clearTimeout(ambientTimer);
      ambientTimer = null;
    }
  }

  function clearReplies(): void {
    for (const timer of replyTimers) clearTimeout(timer);
    replyTimers.clear();
  }

  function clearTick(): void {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function scheduleReply(threadId: string): void {
    if (!autoActivity) return;
    const delay = 20_000 + Math.random() * 40_000;
    const timer = setTimeout(() => {
      replyTimers.delete(timer);
      if (!autoActivity) return;
      const draft = clone(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === threadId);
      if (!thread) return;
      if (addFakeStitch(draft, thread)) commit(draft);
    }, delay);
    replyTimers.add(timer);
  }

  function scheduleAmbient(): void {
    clearAmbient();
    if (!hydrated || !autoActivity) return;
    const delay = 60_000 + Math.random() * 60_000;
    ambientTimer = setTimeout(() => {
      ambientTimer = null;
      if (!autoActivity || !hydrated) return;
      const visible =
        typeof document === "undefined" || !document.hidden;
      if (visible) {
        const draft = clone(state);
        applyNow(draft);
        let did = false;
        if (Math.random() < 0.5) {
          did = addNewThread(draft);
        } else {
          const open = draft.threads.filter(
            (thread) =>
              thread.knottedAt === null &&
              !isFull(thread) &&
              thread.stitches.length > 0,
          );
          for (let attempt = 0; attempt < open.length && !did; attempt += 1) {
            const thread = open[Math.floor(Math.random() * open.length)];
            if (thread && addFakeStitch(draft, thread)) did = true;
          }
        }
        if (did) commit(draft);
      }
      scheduleAmbient();
    }, delay);
  }

  function clearInviteTimer(): void {
    if (inviteTimer !== null) {
      clearTimeout(inviteTimer);
      inviteTimer = null;
    }
  }

  /** An invited fake writer accepts about half the time and stitches 15-45s later. */
  function scheduleInviteReply(threadId: string, penName: string): void {
    if (!autoActivity) return;
    if (!WRITERS.some((writer) => writer.penName === penName)) return;
    if (Math.random() >= 0.5) return;
    const delay = 15_000 + Math.random() * 30_000;
    const timer = setTimeout(() => {
      replyTimers.delete(timer);
      if (!autoActivity) return;
      const draft = clone(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === threadId);
      if (!thread) return;
      if (addFakeStitch(draft, thread, penName)) commit(draft);
    }, delay);
    replyTimers.add(timer);
  }

  /** A fake writer already in an open thread invites me to it. */
  function addInviteToMe(target: InternalState): boolean {
    if (target.me === null) return false;
    const myName = target.me.penName;
    const writerNames = new Set(WRITERS.map((writer) => writer.penName));
    const eligible = target.threads.filter(
      (thread) =>
        thread.knottedAt === null &&
        !isFull(thread) &&
        !threadHasMine(thread, myName) &&
        thread.stitches.some(
          (stitch) =>
            typeof stitch.ownerPenName === "string" &&
            stitch.ownerPenName !== myName &&
            writerNames.has(stitch.ownerPenName),
        ),
    );
    if (eligible.length === 0) return false;
    const thread = eligible[Math.floor(Math.random() * eligible.length)];
    if (!thread) return false;
    const participants = [
      ...new Set(
        thread.stitches
          .map((stitch) => stitch.ownerPenName)
          .filter(
            (name): name is string =>
              typeof name === "string" && name !== myName && writerNames.has(name),
          ),
      ),
    ];
    const namedParticipants = participants.filter((name) =>
      thread.stitches.some(
        (stitch) => stitch.ownerPenName === name && stitch.signature === "named",
      ),
    );
    const pool = namedParticipants.length > 0 ? namedParticipants : participants;
    const inviter = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
    if (inviter === undefined) return false;
    pushNotification(target, "invited", thread.id, inviter);
    return true;
  }

  function scheduleInviteTimer(): void {
    clearInviteTimer();
    if (!hydrated || !autoActivity) return;
    const delay = 120_000 + Math.random() * 120_000;
    inviteTimer = setTimeout(() => {
      inviteTimer = null;
      if (!autoActivity || !hydrated) return;
      const visible = typeof document === "undefined" || !document.hidden;
      if (visible && state.me !== null) {
        const draft = clone(state);
        applyNow(draft);
        if (addInviteToMe(draft)) commit(draft);
      }
      scheduleInviteTimer();
    }, delay);
  }

  function startTick(): void {
    clearTick();
    tickTimer = setInterval(() => {
      // Only commit when the minute changes (which includes day rollover);
      // an idle tick must not clone, persist, or rerender.
      if (minuteKey(nowDate()) === minuteKey(new Date(state.now))) return;
      const draft = clone(state);
      applyNow(draft);
      commit(draft);
    }, 30_000);
  }

  function fakeHistory(today: string): string[] {
    const gaps = new Set([3, 8, 14, 19]);
    const dates: string[] = [];
    for (let daysAgo = 21; daysAgo >= 1; daysAgo -= 1) {
      if (!gaps.has(daysAgo)) dates.push(shiftLocalDate(today, -daysAgo));
    }
    return dates;
  }

  const client: SimClient = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
    getServerSnapshot() {
      return getServerState();
    },

    async signIn({ penName }) {
      const name = penName.trim();
      if (validatePenName(name) !== null) {
        throw new StitchedError(
          "invalid-pen-name",
          "pen name must be 3 to 20 characters with at least one letter or digit",
        );
      }
      if (state.me !== null) throw new StitchedError("not-allowed", "already signed in");
      const draft = freshDraft();
      const saved = identities[name];
      let me: Me;
      let notifications: Notification[];
      if (saved !== undefined) {
        me = clone(saved.me);
        notifications = clone(saved.notifications);
        if (saved.day !== todayString()) me.wordsUsedToday = 0;
      } else {
        me = {
          id: `me-${nextSeq()}`,
          penName: name,
          keptDates: [],
          wordsUsedToday: 0,
          lastSignature: null,
          handMark: null,
          following: [],
          keeps: [],
          blockedHands: [],
        };
        notifications = [];
      }
      draft.me = me;
      draft.notifications = notifications;
      commit(draft);
    },

    async signOut() {
      if (state.me === null) return;
      const draft = freshDraft();
      const me = requireMe(draft);
      identities[me.penName] = {
        me: clone(me),
        notifications: clone(draft.notifications),
        day: todayString(),
      };
      draft.me = null;
      draft.notifications = [];
      commit(draft);
    },

    async openThread({ form, title, text, signature, useSeed }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      if (!FORMS.includes(form)) throw new StitchedError("unknown", "unknown form");
      const trimmedTitle = title === null ? null : title.trim();
      let finalTitle: string | null = null;
      if (trimmedTitle !== null && trimmedTitle !== "") {
        const titleWords = countWords(trimmedTitle);
        if (titleWords < 1) {
          throw new StitchedError("title-too-long", "a title needs at least one real word");
        }
        if (titleWords > TITLE_MAX_WORDS) {
          throw new StitchedError(
            "title-too-long",
            `a title is at most ${TITLE_MAX_WORDS} words`,
          );
        }
        finalTitle = trimmedTitle;
      }
      const words = validateStitchWords(text, me, null);
      const threadId = `thread-${nextSeq()}`;
      const hand = `hand-${nextSeq()}`;
      const stitch: InternalStitch = {
        id: `stitch-${nextSeq()}`,
        threadId,
        hand,
        signature,
        penName: signature === "named" ? me.penName : null,
        isMine: true,
        handMark: pinnedMark(signature, me.handMark),
        ownerPenName: me.penName,
        text,
        createdAt: draft.now,
      };
      const thread: InternalThread = {
        id: threadId,
        form,
        title: finalTitle,
        seed: useSeed ? draft.seed : null,
        createdAt: draft.now,
        knottedAt: null,
        stitches: [stitch],
      };
      draft.threads.push(thread);
      recordPublish(me, words, signature);
      commit(draft);
      scheduleReply(threadId);
      const returned = snapshot.threads.find((entry) => entry.id === threadId);
      if (!returned) throw new StitchedError("unknown", "thread not found");
      return returned;
    },

    async addStitch({ threadId, text, signature }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      const snapThread = snapshotThread(draft, thread);
      const check = canAddStitch(snapThread, me);
      if (!check.ok) {
        throw new StitchedError(check.reason, BLOCK_MESSAGES[check.reason] ?? check.reason);
      }
      const mine = thread.stitches.find((stitch) => stitch.ownerPenName === me.penName);
      if (mine && mine.signature !== signature) {
        throw new StitchedError("not-allowed", "signature is locked for this thread");
      }
      const words = validateStitchWords(text, me, snapThread);
      let hand = mine?.hand ?? null;
      if (hand === null) {
        hand = `hand-${nextSeq()}`;
      }
      const stitch: InternalStitch = {
        id: `stitch-${nextSeq()}`,
        threadId: thread.id,
        hand,
        signature,
        penName: signature === "named" ? me.penName : null,
        isMine: true,
        handMark: pinnedMark(signature, me.handMark),
        ownerPenName: me.penName,
        text,
        createdAt: draft.now,
      };
      thread.stitches.push(stitch);
      recordPublish(me, words, signature);
      if (isFull(thread)) {
        thread.knottedAt = draft.now;
        maybeNotifyKnotted(draft, thread, me.penName);
      }
      commit(draft);
      if (thread.knottedAt === null) scheduleReply(thread.id);
      const returned = snapshot.threads
        .find((entry) => entry.id === thread.id)
        ?.stitches.find((entry) => entry.id === stitch.id);
      if (!returned) throw new StitchedError("unknown", "stitch not found");
      return returned;
    },

    async knot(threadId) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      if (!canKnot(snapshotThread(draft, thread), me)) {
        throw new StitchedError("not-allowed", "cannot knot this thread");
      }
      thread.knottedAt = draft.now;
      maybeNotifyKnotted(draft, thread, me.penName);
      commit(draft);
    },

    async invite({ threadId, penName }) {
      const draft = freshDraft();
      const thread = findThread(draft, threadId);
      if (!canInvite(snapshotThread(draft, thread), draft.me)) {
        throw new StitchedError("not-allowed", "cannot invite anyone to this thread");
      }
      const me = requireMe(draft);
      const name = penName.trim();
      if (name === me.penName) {
        throw new StitchedError("not-allowed", "you cannot invite yourself");
      }
      const known =
        WRITERS.some((writer) => writer.penName === name) ||
        me.following.includes(name) ||
        draft.threads.some((entry) =>
          entry.stitches.some(
            (stitch) => stitch.signature === "named" && stitch.penName === name,
          ),
        );
      if (!known) {
        throw new StitchedError("not-allowed", "unknown pen name");
      }
      sentInvites = [
        ...sentInvites,
        { threadId: thread.id, penName: name, invitedBy: me.penName, at: draft.now },
      ];
      commit(draft);
      scheduleInviteReply(thread.id, name);
    },

    async toggleKeep(threadId) {
      const draft = freshDraft();
      const me = requireMe(draft);
      findThread(draft, threadId);
      me.keeps = me.keeps.includes(threadId)
        ? me.keeps.filter((entry) => entry !== threadId)
        : [...me.keeps, threadId];
      commit(draft);
    },

    async toggleFollow(penName) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const name = penName.trim();
      if (name === "") throw new StitchedError("invalid-pen-name", "pen name is empty");
      if (name === me.penName) {
        throw new StitchedError("not-allowed", "you cannot follow yourself");
      }
      me.following = me.following.includes(name)
        ? me.following.filter((entry) => entry !== name)
        : [...me.following, name];
      commit(draft);
    },

    async block({ threadId, hand }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      const handStitches = thread.stitches.filter((stitch) => stitch.hand === hand);
      if (handStitches.length === 0) {
        throw new StitchedError("not-allowed", "no such hand in this thread");
      }
      if (handStitches.some((stitch) => stitch.ownerPenName === me.penName)) {
        throw new StitchedError("not-allowed", "you cannot block your own hand");
      }
      const exists = me.blockedHands.some(
        (entry) => entry.threadId === threadId && entry.hand === hand,
      );
      if (!exists) me.blockedHands = [...me.blockedHands, { threadId, hand }];
      commit(draft);
    },

    async report(stitchId) {
      const draft = freshDraft();
      requireMe(draft);
      const found = draft.threads.some((thread) =>
        thread.stitches.some((stitch) => stitch.id === stitchId),
      );
      if (!found) throw new StitchedError("not-found", "stitch not found");
    },

    async markNotificationsRead() {
      if (!state.notifications.some((entry) => !entry.read)) return;
      const draft = clone(state);
      draft.notifications = draft.notifications.map((entry) => ({
        ...entry,
        read: true,
      }));
      commit(draft);
    },

    async setHandMark(mark) {
      const draft = freshDraft();
      const me = requireMe(draft);
      if (mark === null) {
        // Clearing is the one retroactive act: the mark leaves my profile
        // and every stitch of mine, going forward and already written.
        me.handMark = null;
        for (const thread of draft.threads) {
          for (const stitch of thread.stitches) {
            if (stitch.ownerPenName === me.penName) {
              stitch.handMark = null;
            }
          }
        }
        commit(draft);
        return;
      }
      validateHandMarkInput(mark);
      // Redoing never rewrites the past: past stitches keep the version
      // they pinned; only future named stitches pin this new one.
      me.handMark = {
        id: `handmark-${nextSeq()}`,
        width: mark.width,
        height: mark.height,
        strokes: clone(mark.strokes),
        createdAt: draft.now,
      };
      commit(draft);
    },

    hydrate() {
      if (hydrated) return;
      hydrated = true;
      const loaded = loadPersisted();
      if (loaded !== null) {
        state = loaded.state;
        seq = loaded.seq;
        dayOffsetDays = loaded.dayOffsetDays;
        autoActivity = loaded.autoActivity;
        identities = loaded.identities;
        openingsIndex = loaded.openingsIndex;
        sentInvites = loaded.invites;
        for (const thread of state.threads) {
          for (const stitch of thread.stitches) {
            if (stitch.ownerPenName === undefined) {
              stitch.ownerPenName = stitch.penName;
            }
          }
        }
        state.ready = true;
        const draft = clone(state);
        applyNow(draft);
        draft.ready = true;
        state = draft;
        snapshot = toSnapshot(state);
      } else {
        state = buildSeedState(nowDate());
        identities = {};
        sentInvites = [];
        state.ready = true;
        snapshot = toSnapshot(state);
      }
      startTick();
      scheduleAmbient();
      scheduleInviteTimer();
      persist();
      emit();
    },

    dispose() {
      clearTick();
      clearAmbient();
      clearInviteTimer();
      clearReplies();
      hydrated = false;
    },

    reset() {
      clearTick();
      clearAmbient();
      clearInviteTimer();
      clearReplies();
      try {
        globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
      } catch {
        // ignore unavailable storage
      }
      seq = 1;
      dayOffsetDays = 0;
      autoActivity = true;
      identities = {};
      openingsIndex = 0;
      sentInvites = [];
      state = buildSeedState(nowDate());
      state.ready = hydrated;
      snapshot = toSnapshot(state);
      persist();
      emit();
      if (hydrated) {
        startTick();
        scheduleAmbient();
        scheduleInviteTimer();
      }
    },

    async signInRandom() {
      await client.signIn({ penName: randomPenName(state.me?.penName ?? null) });
    },

    setAutoActivity(on) {
      autoActivity = on;
      if (!on) {
        clearAmbient();
        clearInviteTimer();
        clearReplies();
      } else {
        scheduleAmbient();
        scheduleInviteTimer();
      }
      persist();
    },

    isAutoActivityOn() {
      return autoActivity;
    },

    stitchLatestMineNow() {
      if (state.me === null) return false;
      const myName = state.me.penName;
      let target: InternalThread | null = null;
      let targetTime = -Infinity;
      for (const thread of state.threads) {
        for (const stitch of thread.stitches) {
          if (stitch.ownerPenName === myName) {
            const time = Date.parse(stitch.createdAt);
            if (time >= targetTime) {
              targetTime = time;
              target = thread;
            }
          }
        }
      }
      if (target === null) return false;
      const draft = clone(state);
      applyNow(draft);
      const draftThread = draft.threads.find((entry) => entry.id === target.id);
      if (!draftThread) return false;
      if (!addFakeStitch(draft, draftThread)) return false;
      commit(draft);
      return true;
    },

    inviteMeNow() {
      if (state.me === null) return false;
      const draft = clone(state);
      applyNow(draft);
      if (!addInviteToMe(draft)) return false;
      commit(draft);
      return true;
    },

    newThreadArrivesNow() {
      const draft = clone(state);
      applyNow(draft);
      if (!addNewThread(draft)) return false;
      commit(draft);
      return true;
    },

    knotRandomOpenThreadImIn() {
      if (state.me === null) return false;
      const myName = state.me.penName;
      const candidates = state.threads.filter(
        (thread) =>
          thread.knottedAt === null && !isFull(thread) && threadHasMine(thread, myName),
      );
      if (candidates.length === 0) return false;
      const picked =
        candidates[Math.floor(Math.random() * candidates.length)] ?? candidates[0];
      const draft = clone(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === picked.id);
      if (!thread) return false;
      thread.knottedAt = draft.now;
      maybeNotifyKnotted(draft, thread, null);
      commit(draft);
      return true;
    },

    giveWritingHistory() {
      if (state.me === null) return;
      const draft = clone(state);
      applyNow(draft);
      if (draft.me === null) return;
      draft.me.keptDates = [
        ...new Set([...draft.me.keptDates, ...fakeHistory(todayString())]),
      ].sort();
      commit(draft);
    },

    skipToTomorrow() {
      dayOffsetDays += 1;
      const draft = clone(state);
      applyNow(draft);
      commit(draft);
    },

    skipDayWithoutWriting() {
      dayOffsetDays += 2;
      const draft = clone(state);
      applyNow(draft);
      commit(draft);
    },

    refillSpool() {
      if (state.me === null) return;
      const draft = clone(state);
      if (draft.me !== null) draft.me.wordsUsedToday = 0;
      commit(draft);
    },
  };

  return client;
}
