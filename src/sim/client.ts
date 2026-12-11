// Fake in-memory StitchedClient for local testing. Deleted with src/sim one day.
import type { StitchedClient } from "@/data/client";
import type { ClientState, Form, HandId, Me, Notification, Signature, Stitch, Thread } from "@/domain/types";
import {
  MAX_STITCHES_PER_HAND,
  SPOOL_WORDS,
  STITCH_MAX_WORDS,
  THREAD_MAX_WORDS,
  TITLE_MAX_WORDS,
  canAddStitch,
  canKnot,
  countWords,
  isFull,
  localDate,
  myHand,
  threadWords,
} from "@/domain/rules";
import { SEED_THREADS } from "./seed/threads";
import { WRITERS } from "./seed/writers";
import { SEED_WORDS } from "./seed/seeds";
import { INCOMING, OPENINGS } from "./seed/incoming";

export const SIM_STORAGE_KEY = "st-sim-v1";

export type SimClient = StitchedClient & {
  hydrate(): void;
  dispose(): void;
  reset(): void;
  signInRandom(): Promise<void>;
  setAutoActivity(on: boolean): void;
  isAutoActivityOn(): boolean;
  stitchLatestMineNow(): boolean;
  newThreadArrivesNow(): boolean;
  knotRandomOpenThreadImIn(): boolean;
  skipToTomorrow(): void;
  skipDayWithoutWriting(): void;
  refillSpool(): void;
};

export function randomPenName(except?: string | null): string {
  const pool = WRITERS.map((writer) => writer.penName).filter((name) => name !== except);
  const list = pool.length > 0 ? pool : WRITERS.map((writer) => writer.penName);
  return list[Math.floor(Math.random() * list.length)] ?? "quiet_writer";
}

// ---------- date helpers (local calendar days) ----------

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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

function cloneState(state: ClientState): ClientState {
  return JSON.parse(JSON.stringify(state)) as ClientState;
}

// ---------- seed state ----------

type Built = { state: ClientState; handOwners: Record<string, string> };

function buildSeedState(now: Date): Built {
  const handOwners: Record<string, string> = {};
  const threads: Thread[] = SEED_THREADS.map((seedThread, threadIndex) => {
    const threadId = `seed-thread-${threadIndex + 1}`;
    const handByWriter = new Map<string, HandId>();
    let handSeq = 0;
    let cursor = now.getTime() - seedThread.openedHoursAgo * 3_600_000;
    const stitches: Stitch[] = seedThread.stitches.map((seedStitch, stitchIndex) => {
      cursor += seedStitch.minutesAfterPrevious * 60_000;
      let hand = handByWriter.get(seedStitch.by);
      if (hand === undefined) {
        handSeq += 1;
        hand = `hand-seed-${threadIndex + 1}-${handSeq}`;
        handByWriter.set(seedStitch.by, hand);
        handOwners[`${threadId}\u0000${hand}`] = seedStitch.by;
      }
      return {
        id: `stitch-seed-${threadIndex + 1}-${stitchIndex + 1}`,
        threadId,
        hand,
        signature: seedStitch.anonymous ? "anonymous" : "named",
        penName: seedStitch.anonymous ? null : seedStitch.by,
        isMine: false,
        text: seedStitch.text,
        createdAt: new Date(cursor).toISOString(),
      };
    });
    const thread: Thread = {
      id: threadId,
      form: seedThread.form,
      title: seedThread.title,
      createdAt: stitches[0]?.createdAt ?? now.toISOString(),
      knottedAt: null,
      stitches,
    };
    if (seedThread.knotted || isFull(thread)) {
      thread.knottedAt = stitches[stitches.length - 1]?.createdAt ?? thread.createdAt;
    }
    return thread;
  });
  return {
    state: {
      ready: false,
      me: null,
      threads,
      notifications: [],
      seed: seedForDate(now),
      now: now.toISOString(),
    },
    handOwners,
  };
}

// Fixed epoch for the server snapshot, so server and first client render agree.
const SERVER_EPOCH = new Date(2026, 0, 15, 12, 0, 0);
let serverSnapshot: ClientState | null = null;
function getServerState(): ClientState {
  if (serverSnapshot === null) {
    serverSnapshot = buildSeedState(SERVER_EPOCH).state;
  }
  return serverSnapshot;
}

// ---------- persisted shape ----------

type StoredSim = {
  version: 1;
  state: ClientState;
  seq: number;
  dayOffsetDays: number;
  autoActivity: boolean;
  savedMe: Me | null;
  savedMeDay: string | null;
  handOwners: Record<string, string>;
  openingsIndex: number;
};

const BLOCK_MESSAGES: Record<string, string> = {
  "signed-out": "signed out",
  knotted: "thread is knotted",
  "twice-in-row": "cannot add a stitch twice in a row",
  "max-per-hand": "already two stitches by this hand in this thread",
  "no-words": "no words left today",
};

const FORMS: Form[] = ["story", "poem", "lyric", "fragment"];

export function createSimClient(): SimClient {
  let state: ClientState = getServerState();
  let seq = 1;
  let dayOffsetDays = 0;
  let autoActivity = true;
  let hydrated = false;
  let savedMe: Me | null = null;
  let savedMeDay: string | null = null;
  let handOwners: Record<string, string> = {};
  let openingsIndex = 0;

  const listeners = new Set<() => void>();
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let ambientTimer: ReturnType<typeof setTimeout> | null = null;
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

  /** Bring a draft's clock, seed and spool in line with the real (offset) day. */
  function applyNow(target: ClientState): boolean {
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

  function freshDraft(): ClientState {
    const draft = cloneState(state);
    applyNow(draft);
    return draft;
  }

  function persist(): void {
    try {
      const stored: StoredSim = {
        version: 1,
        state,
        seq,
        dayOffsetDays,
        autoActivity,
        savedMe,
        savedMeDay,
        handOwners,
        openingsIndex,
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
      if (
        parsed.version !== 1 ||
        !parsed.state ||
        !Array.isArray(parsed.state.threads) ||
        typeof parsed.state.now !== "string"
      ) {
        return null;
      }
      return {
        version: 1,
        state: parsed.state,
        seq: typeof parsed.seq === "number" ? parsed.seq : 10_000,
        dayOffsetDays: typeof parsed.dayOffsetDays === "number" ? parsed.dayOffsetDays : 0,
        autoActivity: parsed.autoActivity !== false,
        savedMe: parsed.savedMe ?? null,
        savedMeDay: parsed.savedMeDay ?? null,
        handOwners: parsed.handOwners ?? {},
        openingsIndex: typeof parsed.openingsIndex === "number" ? parsed.openingsIndex : 0,
      };
    } catch {
      return null;
    }
  }

  function commit(next: ClientState): void {
    state = next;
    persist();
    for (const listener of [...listeners]) listener();
  }

  function emit(): void {
    for (const listener of [...listeners]) listener();
  }

  function ownerKey(threadId: string, hand: HandId): string {
    return `${threadId}\u0000${hand}`;
  }

  function ownerOf(threadId: string, stitch: Stitch): string | null {
    return handOwners[ownerKey(threadId, stitch.hand)] ?? stitch.penName;
  }

  function requireMe(target: ClientState): Me {
    if (target.me === null) throw new Error("signed out");
    return target.me;
  }

  function findThread(target: ClientState, threadId: string): Thread {
    const thread = target.threads.find((entry) => entry.id === threadId);
    if (!thread) throw new Error("thread not found");
    return thread;
  }

  function validateStitchWords(text: string, wordsLeft: number): number {
    const words = countWords(text);
    if (words < 1) throw new Error("a stitch is at least 1 word");
    if (words > STITCH_MAX_WORDS) {
      throw new Error(`a stitch is at most ${STITCH_MAX_WORDS} words`);
    }
    if (words > wordsLeft) throw new Error("not enough words left today");
    return words;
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
    target: ClientState,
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

  function threadHasMine(thread: Thread): boolean {
    return thread.stitches.some((stitch) => stitch.isMine);
  }

  function maybeNotifyKnotted(target: ClientState, thread: Thread): void {
    if (target.me !== null && threadHasMine(thread)) {
      pushNotification(target, "knotted", thread.id, null);
    }
  }

  // ---------- fake writers ----------

  function handOfWriter(thread: Thread, penName: string): HandId | null {
    for (const stitch of thread.stitches) {
      if (ownerOf(thread.id, stitch) === penName) return stitch.hand;
    }
    return null;
  }

  function pickWriter(target: ClientState, thread: Thread): string | null {
    const last = thread.stitches[thread.stitches.length - 1];
    const myHands = new Set(
      thread.stitches.filter((stitch) => stitch.isMine).map((stitch) => stitch.hand),
    );
    const candidates = WRITERS.map((writer) => writer.penName).filter((penName) => {
      if (target.me !== null && penName === target.me.penName) return false;
      const hand = handOfWriter(thread, penName);
      if (hand !== null && myHands.has(hand)) return false;
      if (hand !== null && last !== undefined && hand === last.hand) return false;
      if (last !== undefined && ownerOf(thread.id, last) === penName) return false;
      if (hand !== null) {
        const count = thread.stitches.filter((stitch) => stitch.hand === hand).length;
        if (count >= MAX_STITCHES_PER_HAND) return false;
      }
      return true;
    });
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)] ?? null;
  }

  function pickIncomingText(thread: Thread): string | null {
    const pool = INCOMING.filter((entry) => entry.form === thread.form);
    if (pool.length === 0) return null;
    const used = new Set(thread.stitches.map((stitch) => stitch.text));
    const unused = pool.filter((entry) => !used.has(entry.text));
    const total = threadWords(thread);
    const fits = unused.filter(
      (entry) => total + countWords(entry.text) <= THREAD_MAX_WORDS,
    );
    const list = fits.length > 0 ? fits : unused.length > 0 ? unused : pool;
    return list[Math.floor(Math.random() * list.length)]?.text ?? null;
  }

  function addFakeStitch(target: ClientState, thread: Thread): boolean {
    if (thread.knottedAt !== null || isFull(thread)) return false;
    const penName = pickWriter(target, thread);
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
      handOwners[ownerKey(thread.id, hand)] = penName;
    }
    if (signature === null) {
      signature = Math.random() < 0.6 ? "named" : "anonymous";
    }
    const stitch: Stitch = {
      id: `stitch-${nextSeq()}`,
      threadId: thread.id,
      hand,
      signature,
      penName: signature === "named" ? penName : null,
      isMine: false,
      text,
      createdAt: target.now,
    };
    thread.stitches.push(stitch);
    if (target.me !== null && threadHasMine(thread)) {
      pushNotification(target, "stitched", thread.id, stitch.penName);
    }
    if (isFull(thread)) {
      thread.knottedAt = target.now;
      maybeNotifyKnotted(target, thread);
    }
    return true;
  }

  function addNewThread(target: ClientState): boolean {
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
    handOwners[ownerKey(threadId, hand)] = penName;
    target.threads.push({
      id: threadId,
      form: opening.form,
      title: opening.title,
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
      const draft = cloneState(state);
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
        const draft = cloneState(state);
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

  function startTick(): void {
    clearTick();
    tickTimer = setInterval(() => {
      const draft = cloneState(state);
      applyNow(draft);
      if (draft.now !== state.now) commit(draft);
    }, 30_000);
  }

  function fakeHistory(today: string): string[] {
    const gaps = new Set([3, 8, 14, 19, 23]);
    const dates: string[] = [];
    for (let daysAgo = 24; daysAgo >= 1; daysAgo -= 1) {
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
      return state;
    },
    getServerSnapshot() {
      return getServerState();
    },

    async signIn({ penName }) {
      const name = penName.trim();
      if (name.length < 3 || name.length > 20) {
        throw new Error("pen name must be 3 to 20 characters");
      }
      if (state.me !== null) throw new Error("already signed in");
      const draft = freshDraft();
      let me: Me;
      if (savedMe !== null && savedMe.penName === name) {
        me = JSON.parse(JSON.stringify(savedMe)) as Me;
        if (savedMeDay !== todayString()) me.wordsUsedToday = 0;
      } else {
        me = {
          id: `me-${nextSeq()}`,
          penName: name,
          keptDates: fakeHistory(todayString()),
          wordsUsedToday: 0,
          lastSignature: null,
          following: WRITERS.map((writer) => writer.penName)
            .slice(0, 2)
            .filter((entry) => entry !== name),
          keeps: [],
          blockedHands: [],
        };
      }
      draft.me = me;
      commit(draft);
    },

    async signOut() {
      if (state.me === null) return;
      savedMe = JSON.parse(JSON.stringify(state.me)) as Me;
      savedMeDay = todayString();
      const draft = cloneState(state);
      draft.me = null;
      commit(draft);
    },

    async openThread({ form, title, text, signature }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      if (!FORMS.includes(form)) throw new Error("unknown form");
      const trimmedTitle = title === null ? null : title.trim();
      let finalTitle: string | null = null;
      if (trimmedTitle !== null && trimmedTitle !== "") {
        if (countWords(trimmedTitle) > TITLE_MAX_WORDS) {
          throw new Error(`a title is at most ${TITLE_MAX_WORDS} words`);
        }
        finalTitle = trimmedTitle;
      }
      const wordsLeft = Math.max(0, SPOOL_WORDS - me.wordsUsedToday);
      const words = validateStitchWords(text, wordsLeft);
      const threadId = `thread-${nextSeq()}`;
      const hand = `hand-${nextSeq()}`;
      handOwners[ownerKey(threadId, hand)] = me.penName;
      const stitch: Stitch = {
        id: `stitch-${nextSeq()}`,
        threadId,
        hand,
        signature,
        penName: signature === "named" ? me.penName : null,
        isMine: true,
        text,
        createdAt: draft.now,
      };
      const thread: Thread = {
        id: threadId,
        form,
        title: finalTitle,
        createdAt: draft.now,
        knottedAt: null,
        stitches: [stitch],
      };
      draft.threads.push(thread);
      recordPublish(me, words, signature);
      commit(draft);
      scheduleReply(threadId);
      return thread;
    },

    async addStitch({ threadId, text, signature }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      const check = canAddStitch(thread, me);
      if (!check.ok) {
        throw new Error(BLOCK_MESSAGES[check.reason] ?? check.reason);
      }
      const mine = thread.stitches.find((stitch) => stitch.isMine);
      if (mine && mine.signature !== signature) {
        throw new Error("signature is locked for this thread");
      }
      const wordsLeft = Math.max(0, SPOOL_WORDS - me.wordsUsedToday);
      const words = validateStitchWords(text, wordsLeft);
      let hand = myHand(thread);
      if (hand === null) {
        hand = `hand-${nextSeq()}`;
        handOwners[ownerKey(thread.id, hand)] = me.penName;
      }
      const stitch: Stitch = {
        id: `stitch-${nextSeq()}`,
        threadId: thread.id,
        hand,
        signature,
        penName: signature === "named" ? me.penName : null,
        isMine: true,
        text,
        createdAt: draft.now,
      };
      thread.stitches.push(stitch);
      recordPublish(me, words, signature);
      if (isFull(thread)) {
        thread.knottedAt = draft.now;
        maybeNotifyKnotted(draft, thread);
      }
      commit(draft);
      if (thread.knottedAt === null) scheduleReply(thread.id);
      return stitch;
    },

    async knot(threadId) {
      const draft = freshDraft();
      const me = requireMe(draft);
      const thread = findThread(draft, threadId);
      if (!canKnot(thread, me)) throw new Error("cannot knot this thread");
      thread.knottedAt = draft.now;
      maybeNotifyKnotted(draft, thread);
      commit(draft);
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
      if (name === "") throw new Error("pen name is empty");
      me.following = me.following.includes(name)
        ? me.following.filter((entry) => entry !== name)
        : [...me.following, name];
      commit(draft);
    },

    async block({ threadId, hand }) {
      const draft = freshDraft();
      const me = requireMe(draft);
      findThread(draft, threadId);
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
      if (!found) throw new Error("stitch not found");
    },

    async markNotificationsRead() {
      if (!state.notifications.some((entry) => !entry.read)) return;
      const draft = cloneState(state);
      draft.notifications = draft.notifications.map((entry) => ({
        ...entry,
        read: true,
      }));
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
        savedMe = loaded.savedMe;
        savedMeDay = loaded.savedMeDay;
        handOwners = loaded.handOwners;
        openingsIndex = loaded.openingsIndex;
        if (Object.keys(handOwners).length === 0) {
          for (const thread of state.threads) {
            for (const stitch of thread.stitches) {
              if (stitch.penName !== null) {
                handOwners[ownerKey(thread.id, stitch.hand)] = stitch.penName;
              }
            }
          }
        }
        const draft = cloneState(state);
        applyNow(draft);
        state = draft;
      } else {
        const built = buildSeedState(nowDate());
        state = built.state;
        handOwners = built.handOwners;
      }
      startTick();
      scheduleAmbient();
      persist();
      emit();
    },

    dispose() {
      clearTick();
      clearAmbient();
      clearReplies();
      hydrated = false;
    },

    reset() {
      clearTick();
      clearAmbient();
      clearReplies();
      try {
        globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
      } catch {
        // ignore unavailable storage
      }
      seq = 1;
      dayOffsetDays = 0;
      autoActivity = true;
      savedMe = null;
      savedMeDay = null;
      openingsIndex = 0;
      const built = buildSeedState(nowDate());
      state = built.state;
      handOwners = built.handOwners;
      persist();
      emit();
      if (hydrated) {
        startTick();
        scheduleAmbient();
      }
    },

    async signInRandom() {
      await client.signIn({ penName: randomPenName(state.me?.penName ?? null) });
    },

    setAutoActivity(on) {
      autoActivity = on;
      if (!on) {
        clearAmbient();
        clearReplies();
      } else {
        scheduleAmbient();
      }
      persist();
    },

    isAutoActivityOn() {
      return autoActivity;
    },

    stitchLatestMineNow() {
      if (state.me === null) return false;
      let target: Thread | null = null;
      let targetTime = -Infinity;
      for (const thread of state.threads) {
        for (const stitch of thread.stitches) {
          if (stitch.isMine) {
            const time = Date.parse(stitch.createdAt);
            if (time >= targetTime) {
              targetTime = time;
              target = thread;
            }
          }
        }
      }
      if (target === null) return false;
      const draft = cloneState(state);
      applyNow(draft);
      const draftThread = draft.threads.find((entry) => entry.id === target.id);
      if (!draftThread) return false;
      if (!addFakeStitch(draft, draftThread)) return false;
      commit(draft);
      return true;
    },

    newThreadArrivesNow() {
      const draft = cloneState(state);
      applyNow(draft);
      if (!addNewThread(draft)) return false;
      commit(draft);
      return true;
    },

    knotRandomOpenThreadImIn() {
      if (state.me === null) return false;
      const candidates = state.threads.filter(
        (thread) =>
          thread.knottedAt === null && !isFull(thread) && threadHasMine(thread),
      );
      if (candidates.length === 0) return false;
      const picked =
        candidates[Math.floor(Math.random() * candidates.length)] ?? candidates[0];
      const draft = cloneState(state);
      applyNow(draft);
      const thread = draft.threads.find((entry) => entry.id === picked.id);
      if (!thread) return false;
      thread.knottedAt = draft.now;
      maybeNotifyKnotted(draft, thread);
      commit(draft);
      return true;
    },

    skipToTomorrow() {
      dayOffsetDays += 1;
      const draft = cloneState(state);
      applyNow(draft);
      commit(draft);
    },

    skipDayWithoutWriting() {
      dayOffsetDays += 2;
      const draft = cloneState(state);
      applyNow(draft);
      commit(draft);
    },

    refillSpool() {
      if (state.me === null) return;
      const draft = cloneState(state);
      if (draft.me !== null) draft.me.wordsUsedToday = 0;
      commit(draft);
    },
  };

  return client;
}
