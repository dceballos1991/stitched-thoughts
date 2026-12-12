// The one seam between UI and data. The simulator implements it today; a real backend will later.
//
// Contract note (code#17): `ClientState.seedGloss` carries no terminal
// period — the UI appends it when it shows the gloss
// ("hoarfrost — white frost on grass."). A gloss that already ends with
// a period would read with a double stop; strip it client-side.
import type { ClientState, DailyWallCard, Draft, DraftKey, Form, HandMark, MyStats, PublicStats, SearchQuery, SearchResults, Signature, Stitch, Thread, HandId } from "@/domain/types";

export type StitchedClient = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ClientState;
  getServerSnapshot(): ClientState;

  signIn(input: { penName: string }): Promise<void>;
  signOut(): Promise<void>;

  /**
   * Open a thread. `tags` are the opener's 0–3 thread tags: the client
   * forgivingly normalises each one (`normalizeTag`), then applies the
   * strict `validateTags` check to the normalised list — anything
   * invalid after normalisation, a duplicate, or more than 3 rejects
   * with `invalid-tags`. `lang` is a BCP-47 primary subtag; omitted or
   * unusable, it is auto-detected from the opening.
   *
   * `dailyLineId` (daily line round, WP0) names today's line this
   * opening continues. It is checked against today's line for the
   * opener's shard: a stale or wrong-shard id opens an ordinary
   * headless thread instead (`dailyLineId: null` on the result) and
   * never blocks publishing. Head words never spend spool and never
   * count toward either thread cap.
   *
   * Every thread the seam serves (snapshots, open results, profiles)
   * also carries `dailyLineHead`: the head words resolved from the
   * line table by its `dailyLineId` at serve time — derived, never
   * stored on the thread, and null for headless threads — so a past
   * day's thread still shows the head it began with.
   */
  openThread(input: { form: Form; title: string | null; text: string; signature: Signature; useSeed: boolean; tags: string[]; lang?: string; dailyLineId?: string }): Promise<Thread>;
  /**
   * The reveal wall for one line (daily line round, WP0): at most six
   * other continuations of that line as words-only cards — thread id
   * and the continuation's opening words, nothing else. No bylines,
   * times, counts, colours, or owner fields cross this seam, and the
   * order is shuffled with a stable per-viewer-per-day seed (ruling
   * T3), so reopening the sheet never reshuffles the sample. Gating
   * (only after a publish today) is the caller's; an unknown line id
   * returns no cards. Optional while clients grow into it: a client
   * without it has no wall.
   */
  getDailyWall?(lineId: string): Promise<DailyWallCard[]>;
  /**
   * Universal search (round 3, code#13; privacy F3/F4/F8/F9 — this
   * docblock is the full contract a backend must implement): the
   * client does the matching — writers, tags, threads — and the UI
   * never searches the snapshot itself. Async and backend-shaped.
   * Anonymity is enforced inside: a writer result only ever leads to
   * named stitches, and a thread row matched by an anonymous stitch
   * shows a window of the words and nothing about who wrote them.
   *
   * Scope: `scope` defaults to "all". A leading `#` in `q` means the
   * tags scope and a leading `@` the writers scope, and either prefix
   * wins over an explicit `query.scope`. The tags scope returns the
   * matching tag rows plus the threads carrying a matching tag (scored
   * by the tag alone, snippet and byline null) — never stitch-text
   * matches.
   *
   * Limit: caps each group separately. Default 20; fractional values
   * floor; a limit ≤ 0 returns empty groups; a non-finite limit falls
   * back to the default. An empty term (or only a prefix) returns
   * empty groups.
   *
   * Languages and blocks: thread results and the tag corpus are
   * filtered to the reader's languages unless `allLanguages` is set;
   * the writers group is never language-filtered (pen names have no
   * language). The reader's blocks apply before scoring, snippet
   * selection and every projection (F8): a thread whose opening hand
   * is blocked never surfaces, a blocked stitch never scores, quotes
   * or names a byline, and writers/tags come only from visible work.
   * Reader context comes from the session, never from a
   * client-supplied list.
   *
   * Ordering: already ordered by the client/server — the UI never
   * re-sorts. Writers by score, then pen name. Tags by score, then
   * tag text (no counts anywhere, F9). Threads by relevance (best of
   * title, tag and best visible stitch; in the tags scope, tag only),
   * then the server-internal opaque rank frozen at the daily snapshot
   * boundary and bucketed coarsely, then newest thread first, then
   * thread id. Rank itself never appears in any payload (F4), and no
   * hand identity ever takes part.
   *
   * Thread rows are minimal projections (`SearchThreadResult`, F3):
   * thread id, heading (title or first words), form, lang, tags, a
   * windowed snippet (match ± a few words, ranges recomputed on the
   * window), a byline only when the matched stitch was signed named
   * and is visible to this reader, and the opening day coarsened to
   * the UTC day. No full thread, no matched-stitch id, no hands, no
   * rank, no exact timestamps. `snippet` and `byline` are both null
   * when no stitch matched (title- or tag-only match, or tags scope).
   * A daily-line head scores like a title (daily line round, WP0): a
   * match found only in the head carries no snippet and no byline —
   * the head is a given of the day and has no hand to name.
   */
  search(query: SearchQuery): Promise<SearchResults>;
  /**
   * One writer's frozen daily public numbers, fetched per profile
   * (privacy F7): named work only, as of the last UTC boundary. Null
   * when no snapshot exists for the writer. Optional while test
   * doubles grow into it; a real client must implement it per profile
   * only — never a bulk map of every writer.
   */
  getPublicStats?(penName: string): Promise<PublicStats | null>;
  /**
   * Existing tags for converging spellings (privacy F17): the prefix
   * is trimmed and one leading `#` is optional. Whole-tag prefix
   * matches come first, then token-score matches; ties are
   * alphabetical — no usage counts order results (F9). At most 10
   * results, scoped to the reader-visible corpus: the reader's
   * languages and blocks filter exactly as in search.
   */
  suggestTags(prefix: string): Promise<string[]>;
  /** Set the reader's languages (primary subtags; [] = all). Applies signed in or out. */
  setReadLanguages(langs: string[]): Promise<void>;
  /** My live counts including anonymous work; zeros while signed out. */
  getMyStats(): Promise<MyStats>;
  addStitch(input: { threadId: string; text: string; signature: Signature }): Promise<Stitch>;
  knot(threadId: string): Promise<void>;
  /** invite a pen name to continue a thread you're in; they get an "invited" notification */
  invite(input: { threadId: string; penName: string }): Promise<void>;

  toggleKeep(threadId: string): Promise<void>;
  toggleFollow(penName: string): Promise<void>;
  block(input: { threadId: string; hand: HandId }): Promise<void>;
  report(stitchId: string): Promise<void>;
  markNotificationsRead(): Promise<void>;
  /**
   * Remember that I have now seen every stitch currently in this thread:
   * later stitches are "new since I last read" until I open it again.
   * Optional so clients without read state need not invent any; the
   * simulator implements it and a real client must be able to. Writes
   * for one thread apply in call order (code#10).
   */
  markThreadRead?(threadId: string): Promise<void>;
  /** set (or clear with null) my hand mark; future named stitches pin the new version */
  setHandMark(mark: Omit<HandMark, "id" | "createdAt"> | null): Promise<void>;

  /**
   * Rest writing on this device (idea 2): autosave replaces the draft for
   * its thread (or the one new-thread draft). Saving an empty draft rests
   * nothing. Optional while clients grow into it; the real client must
   * implement it (on-device storage is enough — drafts never leave).
   * Drafts are keyed per identity (privacy F11): one writer's drafts are
   * never offered to another identity on the same device; they return
   * only when the same identity signs back in.
   *
   * Ordering and failures (code#10): writes for the same draft key apply
   * in call order, even when callers do not await them — a discard issued
   * before a save never lands after it. A rejected write rejects its
   * promise; the UI surfaces that as a quiet toast, never silent loss.
   * The first ready snapshot should already carry any resting drafts
   * (code#11), so an untouched composer never needs to save over one it
   * has not adopted.
   */
  saveDraft?(draft: Draft): Promise<void>;
  /**
   * Discard a resting draft by key (the composer's one explicit discard).
   * Same call-order guarantee as saveDraft for the same key; rejections
   * reach the caller for the same quiet toast.
   */
  discardDraft?(key: DraftKey): Promise<void>;
};
