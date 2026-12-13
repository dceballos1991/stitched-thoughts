// A shape-true fake StitchedClient over a caller-held ClientState
// (plan 04): feature tests build their state, hand it here, and drive
// the real client seam instead of hand-rolling eleven near-identical
// fakes. Publishing, spool debiting, idempotent retries and the paged
// reads behave like the frozen contract; storage-shaped surfaces
// (draft rejection, invite scheduling, visibility oracles) stay simple
// test-double behaviour and are documented as such inline. The real
// arms are the sim (today) and the HTTP client (plan 14a), which the
// conformance suite in contract/ exercises.
import type { StitchedClient } from "@/data/client";
import { StitchedError } from "@/data/errors";
import {
  DEFAULT_EMAIL_PREFERENCES,
  LIMITS,
  countForText,
  detectLanguage,
  feedCardForThread,
  followingFeed,
  inviteCandidates,
  isFull,
  knottedFeed,
  localDate,
  myStats as computeMyStats,
  normalizePenName,
  normalizeProfileNote,
  normalizeReadLanguages,
  normalizeTag,
  openFeed,
  penNameSkeleton,
  primaryLanguageSubtag,
  profileNoteProblem,
  deriveStrands,
  signupCadence,
  spoolLeftToday,
  strandOf,
  threadUnits,
  validatePenName,
  validateTags,
  validateTitle,
  visibleStitches,
  writerProfile,
  type CountUnit,
} from "@/domain/rules";
import type { ClientState, Draft, DraftKey, EmailPreferences, HandMark, Me, Signature, SignupLetters, Stitch, Thread } from "@/domain/types";

/** The preferences a claim-screen letters submission records in
 * the fake: the mapped cadence over the all-off default. */
function signupPrefs(letters: SignupLetters): EmailPreferences {
  return {
    ...DEFAULT_EMAIL_PREFERENCES,
    lineCadence: signupCadence({
      weekly: letters.weekly === true,
      daily: letters.daily === true,
    }),
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const PAGE_SIZE = 20;

function pageOf<T>(
  items: readonly T[],
  cursor: string | undefined,
): { page: T[]; nextCursor: string | null } {
  const offset = cursor === undefined ? 0 : Math.max(0, Number.parseInt(cursor, 10) || 0);
  const page = items.slice(offset, offset + PAGE_SIZE);
  const next = offset + PAGE_SIZE;
  return { page, nextCursor: next < items.length ? String(next) : null };
}

function freshMe(penName: string, readLanguages: string[]): Me {
  return {
    id: "fake-me",
    penName,
    claimed: true,
    keptDates: [],
    spoolByUnit: { word: 0, char: 0 },
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [...readLanguages],
    blockedHands: [],
    lastReadStitchIds: {},
  };
}

export type FakeStitchedClient = StitchedClient & {
  /** Test-only: replace the whole snapshot and notify (simulates a poll/push arrival). */
  setStateForTest(next: ClientState): void;
};

export function makeFakeStitchedClient(initial: ClientState): FakeStitchedClient {
  let state: ClientState = clone(initial);
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  let seq = 0;
  const nextId = (prefix: string): string => `${prefix}-fake-${(seq += 1)}`;
  const ledger = new Map<string, string>();
  const draftQueues = new Map<string, Promise<void>>();

  function enqueue(key: string, op: () => void): Promise<void> {
    const chained = (draftQueues.get(key) ?? Promise.resolve()).then(op);
    const tail = chained.catch(() => undefined);
    draftQueues.set(key, tail);
    void tail.then(() => {
      if (draftQueues.get(key) === tail) draftQueues.delete(key);
    });
    return chained;
  }

  function requireMe(): Me {
    if (state.me === null) throw new StitchedError("signed-out", "signed out");
    return state.me;
  }

  function requireClaimed(): Me {
    const me = requireMe();
    if (!me.claimed) throw new StitchedError("not-allowed", "pen name not claimed");
    return me;
  }

  function recordPublish(me: Me, counted: ReturnType<typeof countForText>, signature: Signature): void {
    const spent = me.spoolByUnit ?? { word: me.wordsUsedToday ?? 0, char: 0 };
    spent[counted.unit] += counted.units;
    me.spoolByUnit = spent;
    me.wordsUsedToday = spent.word;
    const today = localDate(state.now);
    if (!me.keptDates.includes(today)) me.keptDates = [...me.keptDates, today].sort();
    me.lastSignature = signature;
  }

  function validateCounted(
    text: string,
    me: Me,
    thread: Thread | null,
  ): ReturnType<typeof countForText> {
    const counted = countForText(text);
    if (counted.units < 1) throw new StitchedError("empty", "a stitch is at least 1 word");
    if (counted.units > LIMITS[counted.unit].stitch) {
      throw new StitchedError("too-long", "a stitch is too long");
    }
    if (thread !== null && counted.units > LIMITS[counted.unit].thread - threadUnits(thread, counted.unit)) {
      throw new StitchedError("thread-full", "not enough room left in this thread");
    }
    if (counted.units > spoolLeftToday(me, counted.unit)) {
      throw new StitchedError("no-words", "not enough left today");
    }
    return counted;
  }

  function findThread(threadId: string): Thread {
    const thread = state.threads.find((entry) => entry.id === threadId);
    if (!thread) throw new StitchedError("not-found", "thread not found");
    return thread;
  }

  function makeStitch(
    threadId: string,
    hand: string,
    text: string,
    signature: Signature,
    me: Me,
    parentStitchId: string | null = null,
  ): Stitch {
    const base: Stitch = {
      id: nextId("stitch"),
      threadId,
      parentStitchId,
      hand,
      signature,
      penName: signature === "named" ? me.penName : null,
      isMine: true,
      text,
      createdAt: state.now,
    };
    return signature === "anonymous" ? base : { ...base, handMark: me.handMark ?? null };
  }

  const client: StitchedClient = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    getServerSnapshot: () => state,

    async signIn({ penName, letters }) {
      if (state.me !== null) throw new StitchedError("not-allowed", "already signed in");
      state = {
        ...state,
        me: freshMe(normalizePenName(penName), state.readLanguages),
        ...(letters !== undefined ? { emailPreferences: signupPrefs(letters) } : {}),
      };
      notify();
    },

    async getEmailPreferences() {
      if (state.me === null) return { ...DEFAULT_EMAIL_PREFERENCES };
      return clone(state.emailPreferences ?? DEFAULT_EMAIL_PREFERENCES);
    },

    async setEmailPreferences(prefs) {
      if (state.me === null) throw new StitchedError("not-allowed", "signed out");
      state = { ...state, emailPreferences: clone(prefs) };
      notify();
    },

    async signOut() {
      if (state.me === null) return;
      state = { ...state, me: null };
      notify();
    },

    async signOutEverywhere() {
      await client.signOut();
    },

    async requestMagicLink() {
      // Test double: no mail, no session change.
    },

    async claimPenName(input) {
      if (input.acceptTerms !== true || input.ageAttestation !== true) {
        throw new StitchedError("not-allowed", "terms and age attestation are required");
      }
      const name = normalizePenName(input.penName);
      const readLanguages = normalizeReadLanguages(input.readLanguages ?? []);
      if (state.me !== null) {
        if (penNameSkeleton(name) !== penNameSkeleton(state.me.penName)) {
          throw new StitchedError("not-allowed", "already claimed");
        }
        state = {
          ...state,
          readLanguages,
          me: { ...state.me, claimed: true, readLanguages },
          ...(input.letters !== undefined
            ? { emailPreferences: signupPrefs(input.letters) }
            : {}),
        };
      } else {
        state = {
          ...state,
          readLanguages,
          me: { ...freshMe(name, readLanguages), readLanguages },
          ...(input.letters !== undefined
            ? { emailPreferences: signupPrefs(input.letters) }
            : {}),
        };
      }
      notify();
    },

    async checkPenNameAvailability(penName) {
      const taken = new Set<string>();
      for (const thread of state.threads) {
        for (const stitch of thread.stitches) {
          if (stitch.penName !== null) taken.add(stitch.penName);
        }
      }
      return { available: validatePenName(normalizePenName(penName), taken) === null };
    },

    async openThread(input) {
      const prior = ledger.get(input.clientMutationId);
      if (prior?.startsWith("thread:")) {
        const existing = state.threads.find((entry) => entry.id === prior.slice(7));
        if (existing) return clone(existing);
      }
      const me = requireClaimed();
      const tags: string[] = [];
      for (const raw of input.tags ?? []) {
        const tag = normalizeTag(raw);
        if (tag === null) throw new StitchedError("invalid-tags", "invalid tag");
        tags.push(tag);
      }
      const tagCheck = validateTags(tags);
      if (!tagCheck.ok) throw new StitchedError("invalid-tags", "invalid tags");
      const title = input.title === null ? null : input.title.trim() || null;
      if (title !== null && !validateTitle(title)) {
        throw new StitchedError("title-too-long", "that title is too long");
      }
      const counted = validateCounted(input.text, me, null);
      const langPrimary = input.lang !== undefined ? primaryLanguageSubtag(input.lang) : "";
      const threadId = nextId("thread");
      const stitch = makeStitch(threadId, nextId("hand"), input.text, input.signature, me);
      const thread: Thread = {
        id: threadId,
        form: input.form,
        title,
        seed: input.useSeed ? state.seed : null,
        tags,
        lang: langPrimary !== "" ? langPrimary : detectLanguage(input.text),
        /* Daily line (D-50): the fake accepts the id only when it is
           the state's current line; anything else opens headless. */
        dailyLineId:
          input.dailyLineId !== undefined && input.dailyLineId === state.dailyLine?.id
            ? input.dailyLineId
            : null,
        dailyLineHead:
          input.dailyLineId !== undefined && input.dailyLineId === state.dailyLine?.id
            ? (state.dailyLine?.text ?? null)
            : null,
        createdAt: state.now,
        knottedAt: null,
        keptByMe: false,
        stitches: [stitch],
        strands: [{ endStitchId: stitch.id, length: 1, knotted: false }],
      };
      recordPublish(me, counted, input.signature);
      ledger.set(input.clientMutationId, `thread:${threadId}`);
      state = { ...state, threads: [...state.threads, thread] };
      notify();
      return clone(thread);
    },

    async addStitch(input) {
      const prior = ledger.get(input.clientMutationId);
      if (prior?.startsWith("stitch:")) {
        const stitchId = prior.slice(7);
        for (const thread of state.threads) {
          const existing = thread.stitches.find((entry) => entry.id === stitchId);
          if (existing) return clone(existing);
        }
      }
      const me = requireClaimed();
      const thread = findThread(input.threadId);
      const mine = thread.stitches.find((stitch) => stitch.isMine);
      if (mine && mine.signature !== input.signature) {
        throw new StitchedError("not-allowed", "signature is locked for this thread");
      }
      // Strands (ST0): the fake records the parent it was given (or
      // the last stitch, like the sim's omitted-after fallback) and
      // re-derives the strand shape; collision and split-limit
      // verdicts stay the sim's job in feature tests.
      const parentStitchId =
        input.afterStitchId ?? thread.stitches[thread.stitches.length - 1]?.id ?? null;
      const counted = validateCounted(input.text, me, {
        ...thread,
        stitches: strandOf(thread, parentStitchId ?? ""),
      });
      const stitch = makeStitch(
        thread.id,
        mine?.hand ?? nextId("hand"),
        input.text,
        input.signature,
        me,
        parentStitchId,
      );
      thread.stitches.push(stitch);
      if (mine === undefined) stitch.isMine = true;
      recordPublish(me, counted, input.signature);
      ledger.set(input.clientMutationId, `stitch:${stitch.id}`);
      if (isFull(thread)) thread.knottedAt = state.now;
      thread.strands = deriveStrands(thread);
      state = { ...state };
      notify();
      return clone(stitch);
    },

    async knot(threadId, endStitchId) {
      const me = requireClaimed();
      void me;
      const thread = findThread(threadId);
      if (thread.knottedAt !== null) throw new StitchedError("not-allowed", "already knotted");
      const endId =
        endStitchId ?? thread.stitches[thread.stitches.length - 1]?.id;
      if (endId === undefined) throw new StitchedError("not-allowed", "already knotted");
      thread.strands = deriveStrands(thread, [
        ...thread.strands.filter((strand) => strand.knotted).map((strand) => strand.endStitchId),
        endId,
      ]);
      if (thread.strands.every((strand) => strand.knotted)) thread.knottedAt = state.now;
      state = { ...state };
      notify();
    },

    async invite(input) {
      // Uniform response like the sim: only a recorded invite mutates.
      const thread = state.threads.find((entry) => entry.id === input.threadId);
      if (!thread) throw new StitchedError("not-found", "thread not found");
      const me = state.me;
      if (me === null || thread.knottedAt !== null) return;
      if (!thread.stitches.some((stitch) => stitch.isMine)) return;
      const name = input.penName.trim();
      if (name === "" || name === me.penName) return;
      const known =
        me.following.includes(name) ||
        state.threads.some((entry) =>
          entry.stitches.some((stitch) => stitch.signature === "named" && stitch.penName === name),
        );
      if (!known) return;
      const sent = state.sentInvites ?? [];
      if (sent.some((entry) => entry.threadId === thread.id && entry.penName === name)) return;
      state = { ...state, sentInvites: [...sent, { threadId: thread.id, penName: name }] };
      notify();
    },

    async toggleKeep(threadId) {
      const me = requireMe();
      const keeping = !me.keeps.includes(threadId);
      const thread = state.threads.find((entry) => entry.id === threadId);
      state = {
        ...state,
        me: {
          ...me,
          keeps: keeping ? [...me.keeps, threadId] : me.keeps.filter((id) => id !== threadId),
        },
        threads: state.threads.map((entry) =>
          entry.id === threadId ? { ...entry, keptByMe: keeping } : entry,
        ),
      };
      void thread;
      notify();
    },

    async toggleFollow(penName) {
      const me = requireMe();
      const name = penName.trim();
      if (name === "") throw new StitchedError("invalid-pen-name", "pen name is empty");
      if (name === me.penName) throw new StitchedError("not-allowed", "you cannot follow yourself");
      state = {
        ...state,
        me: {
          ...me,
          following: me.following.includes(name)
            ? me.following.filter((entry) => entry !== name)
            : [...me.following, name],
        },
      };
      notify();
    },

    async block(input) {
      const me = requireMe();
      if (me.blockedHands.some((e) => e.threadId === input.threadId && e.hand === input.hand)) return;
      state = {
        ...state,
        me: { ...me, blockedHands: [...me.blockedHands, { threadId: input.threadId, hand: input.hand }] },
      };
      notify();
    },

    async report(stitchId) {
      requireMe();
      const found = state.threads.some((thread) =>
        thread.stitches.some((stitch) => stitch.id === stitchId),
      );
      if (!found) throw new StitchedError("not-found", "stitch not found");
    },

    async markNotificationsRead() {
      state = {
        ...state,
        notifications: state.notifications.map((entry) => ({ ...entry, read: true })),
      };
      notify();
    },

    async markThreadRead(threadId) {
      const me = requireMe();
      const thread = findThread(threadId);
      const last = thread.stitches[thread.stitches.length - 1];
      if (last === undefined) return;
      const markers = me.lastReadStitchIds ?? {};
      const currentId = markers[threadId];
      const currentIndex =
        currentId === undefined ? -1 : thread.stitches.findIndex((s) => s.id === currentId);
      if (currentIndex >= thread.stitches.length - 1) return;
      state = {
        ...state,
        me: { ...me, lastReadStitchIds: { ...markers, [threadId]: last.id } },
      };
      notify();
    },

    async setProfileNote(note) {
      const me = requireMe();
      const normalized = normalizeProfileNote(note);
      if (profileNoteProblem(normalized) !== null) {
        throw new StitchedError("too-long", "that note is too long");
      }
      state = { ...state, me: { ...me, profileNote: normalized } };
      notify();
    },

    async setHandMark(mark) {
      const me = requireMe();
      if (mark === null) {
        state = {
          ...state,
          me: { ...me, handMark: null },
          threads: state.threads.map((thread) => ({
            ...thread,
            stitches: thread.stitches.map((stitch) =>
              stitch.isMine ? { ...stitch, handMark: null } : stitch,
            ),
          })),
        };
        notify();
        return;
      }
      state = {
        ...state,
        me: {
          ...me,
          handMark: {
            id: nextId("handmark"),
            width: mark.width,
            height: mark.height,
            strokes: clone(mark.strokes),
            createdAt: state.now,
          },
        },
      };
      notify();
    },

    async search() {
      return { writers: [], tags: [], threads: [] };
    },

    async fetchFeedPage(kind, cursor) {
      const threads =
        kind === "knotted"
          ? knottedFeed(state)
          : kind === "following"
            ? followingFeed(state)
            : openFeed(state);
      const { page, nextCursor } = pageOf(threads, cursor);
      return {
        cards: page.map((thread) => feedCardForThread(thread, visibleStitches(thread, state.me))),
        nextCursor,
      };
    },

    async fetchThread(id) {
      const thread = state.threads.find((entry) => entry.id === id);
      return thread === undefined ? null : clone(thread);
    },

    async fetchHandMarksByIds(markIds) {
      // D-51 public lookup, fake arm: only marks pinned on named
      // stitches in the fixture state resolve.
      const wanted = new Set(markIds);
      const found = new Map<string, HandMark>();
      for (const thread of state.threads) {
        for (const stitch of thread.stitches) {
          if (stitch.signature !== "named" || !stitch.handMark) continue;
          if (wanted.has(stitch.handMark.id) && !found.has(stitch.handMark.id)) {
            found.set(stitch.handMark.id, clone(stitch.handMark));
          }
        }
      }
      return [...new Set(markIds)].flatMap((id) => {
        const mark = found.get(id);
        return mark === undefined ? [] : [mark];
      });
    },

    async fetchMyAnonymousThreads() {
      if (state.me === null) {
        return [];
      }
      const latestAnonymous = (thread: Thread): number => {
        let latest = 0;
        for (const stitch of thread.stitches) {
          if (stitch.isMine && stitch.signature === "anonymous") {
            const at = Date.parse(stitch.createdAt);
            if (!Number.isNaN(at) && at > latest) {
              latest = at;
            }
          }
        }
        return latest;
      };
      return clone(
        state.threads
          .filter((thread) =>
            thread.stitches.some(
              (stitch) => stitch.isMine && stitch.signature === "anonymous",
            ),
          )
          .sort((a, b) => {
            const byTime = latestAnonymous(b) - latestAnonymous(a);
            return byTime !== 0 ? byTime : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
          }),
      );
    },

    async fetchProfilePage(penName, cursor) {
      const profile = writerProfile(state, penName, null);
      if (profile === null) return { profile: null, nextCursor: null };
      const { page, nextCursor } = pageOf(profile.threads, cursor);
      return { profile: { ...profile, threads: page }, nextCursor };
    },

    async fetchNotificationsPage(cursor) {
      const { page, nextCursor } = pageOf(state.notifications, cursor);
      return { notifications: clone(page), nextCursor };
    },

    async getInviteCandidates(threadId) {
      const thread = state.threads.find((entry) => entry.id === threadId);
      if (!thread || state.me === null) return [];
      return inviteCandidates(state, thread).map((penName) => {
        let latest: Stitch | undefined;
        for (const stitch of thread.stitches) {
          if (stitch.signature === "named" && stitch.penName === penName) latest = stitch;
        }
        if (latest === undefined) return { penName, recentLine: null };
        const words = latest.text.trim().split(/\s+/u).filter(Boolean);
        const lead = words.slice(0, 6).join(" ");
        return { penName, recentLine: words.length > 6 ? `${lead}...` : lead };
      });
    },

    async fetchSeed() {
      return { word: state.seed, gloss: state.seedGloss ?? null };
    },

    async fetchSentInvites() {
      return clone(state.sentInvites ?? []);
    },

    async getPublicStats() {
      return null;
    },

    /* Daily wall (D-50): words-only cards over the fixture state, in
       state order. The fake has no viewer/day hash (documented
       divergence from the sim's stable shuffle); the shape and the
       mine-excluded rule match the contract. */
    async getDailyWall(lineId) {
      const cards: { threadId: string; text: string }[] = [];
      for (const thread of state.threads) {
        if (thread.dailyLineId !== lineId) continue;
        const opening = thread.stitches[0];
        if (opening === undefined || opening.isMine) continue;
        cards.push({ threadId: thread.id, text: opening.text });
        if (cards.length >= 6) break;
      }
      return cards;
    },

    async suggestTags() {
      return [];
    },

    async setReadLanguages(langs) {
      const normalized = normalizeReadLanguages(langs ?? []);
      state = {
        ...state,
        readLanguages: normalized,
        me: state.me === null ? null : { ...state.me, readLanguages: normalized },
      };
      notify();
    },

    async getMyStats() {
      return computeMyStats(state);
    },

    async saveDraft(draft) {
      const key = draftKeyOf(draft);
      const queueKey = key.kind === "stitch" ? `draft:stitch:${key.threadId}` : "draft:new-thread";
      await enqueue(queueKey, () => {
        const rest: Draft[] = (state.drafts ?? []).filter((entry) => !sameKey(entry, key));
        const stamped: Draft = { ...clone(draft), updatedAt: state.now };
        /* Mirrors the simulator's draftIsEmpty: blank words with nothing
           else chosen rest nothing (a draft holding only a daily-line
           id likewise rests nothing). */
        const isEmpty =
          stamped.text.trim() === "" &&
          stamped.signature === null &&
          (stamped.kind === "stitch" ||
            (stamped.title.trim() === "" &&
              stamped.form === "fragment" &&
              (stamped.tags ?? []).length === 0 &&
              (stamped.lang ?? null) === null &&
              (stamped.tagInput ?? "") === ""));
        state = { ...state, drafts: isEmpty ? rest : [...rest, stamped] };
        notify();
      });
    },

    async discardDraft(key) {
      const queueKey = key.kind === "stitch" ? `draft:stitch:${key.threadId}` : "draft:new-thread";
      await enqueue(queueKey, () => {
        state = { ...state, drafts: (state.drafts ?? []).filter((entry) => !sameKey(entry, key)) };
        notify();
      });
    },
  };

  const fake = client as FakeStitchedClient;
  fake.setStateForTest = (next: ClientState): void => {
    state = clone(next);
    notify();
  };
  return fake;
}

function draftKeyOf(draft: Draft): DraftKey {
  return draft.kind === "stitch"
    ? { kind: "stitch", threadId: draft.threadId }
    : { kind: "new-thread" };
}

function sameKey(draft: Draft, key: DraftKey): boolean {
  return key.kind === "stitch"
    ? draft.kind === "stitch" && draft.threadId === key.threadId
    : draft.kind === "new-thread";
}

// Re-exported so feature tests can type their counters without reaching
// into the domain module for the unit union.
export type { CountUnit };
