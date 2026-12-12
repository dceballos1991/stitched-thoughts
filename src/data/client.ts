// The one seam between UI and data. The simulator implements it today; a real backend will later.
//
// Contract note (code#17): `ClientState.seedGloss` carries no terminal
// period — the UI appends it when it shows the gloss
// ("hoarfrost — white frost on grass."). A gloss that already ends with
// a period would read with a double stop; strip it client-side.
import type { ClientState, Draft, DraftKey, Form, HandMark, MyStats, SearchQuery, SearchResults, Signature, Stitch, Thread, HandId } from "@/domain/types";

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
   */
  openThread(input: { form: Form; title: string | null; text: string; signature: Signature; useSeed: boolean; tags: string[]; lang?: string }): Promise<Thread>;
  /**
   * Universal search (round 3, code#13 — this docblock is the full
   * contract a backend must implement): the client does the matching —
   * writers, tags, threads — and the UI never searches the snapshot
   * itself. Async and backend-shaped. Anonymity is enforced inside: a
   * writer result only ever leads to named stitches, and a thread
   * snippet matched by an anonymous stitch carries no author fields.
   *
   * Scope: `scope` defaults to "all". A leading `#` in `q` means the
   * tags scope and a leading `@` the writers scope, and either prefix
   * wins over an explicit `query.scope`. The tags scope returns the
   * matching tag rows plus the threads carrying a matching tag (scored
   * by the tag alone, snippet and matchedStitchId null) — never
   * stitch-text matches.
   *
   * Limit: caps each group separately. Default 20; fractional values
   * floor; a limit ≤ 0 returns empty groups; a non-finite limit falls
   * back to the default. An empty term (or only a prefix) returns
   * empty groups.
   *
   * Languages: thread results and the tag corpus are filtered to the
   * reader's languages unless `allLanguages` is set; the writers group
   * is never language-filtered (pen names have no language).
   *
   * Ordering: writers by score, then pen name. Tags by score, then
   * client-internal usage count, then tag text. Threads by relevance
   * (best of title, tag and best stitch; in the tags scope, tag only),
   * then the client's internal opaque rank, then newest thread first,
   * then thread id. No hand identity ever takes part.
   *
   * Snippets: `snippet.text` is the best-matching stitch's words and
   * `ranges` are [start, end) code-unit spans into that original text
   * (accents and combining marks intact), marking only the matched
   * characters. `snippet` and `matchedStitchId` are both null when no
   * stitch matched (title- or tag-only match, or the tags scope).
   */
  search(query: SearchQuery): Promise<SearchResults>;
  /**
   * Existing tags for converging spellings (code#13): the prefix is
   * trimmed and one leading `#` is optional. Whole-tag prefix matches
   * come first (most-used first among them), then token-score matches
   * (most-used first among ties, then alphabetical). An empty prefix
   * returns the most-used tags. At most 10 results, over all threads
   * regardless of the reader's languages.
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
