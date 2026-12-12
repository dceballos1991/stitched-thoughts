// The one seam between UI and data. The simulator implements it today; a real backend will later.
//
// Contract note (code#17): `ClientState.seedGloss` carries no terminal
// period — the UI appends it when it shows the gloss
// ("hoarfrost — white frost on grass."). A gloss that already ends with
// a period would read with a double stop; strip it client-side.
import type { ClientState, Draft, DraftKey, Form, HandMark, Signature, Stitch, Thread, HandId } from "@/domain/types";

export type StitchedClient = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ClientState;
  getServerSnapshot(): ClientState;

  signIn(input: { penName: string }): Promise<void>;
  signOut(): Promise<void>;

  openThread(input: { form: Form; title: string | null; text: string; signature: Signature; useSeed: boolean }): Promise<Thread>;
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
   * simulator implements it and a real client must be able to.
   */
  markThreadRead?(threadId: string): Promise<void>;
  /** set (or clear with null) my hand mark; future named stitches pin the new version */
  setHandMark(mark: Omit<HandMark, "id" | "createdAt"> | null): Promise<void>;

  /**
   * Rest writing on this device (idea 2): autosave replaces the draft for
   * its thread (or the one new-thread draft). Saving an empty draft rests
   * nothing. Optional while clients grow into it; the real client must
   * implement it (on-device storage is enough — drafts never leave).
   */
  saveDraft?(draft: Draft): Promise<void>;
  /** Discard a resting draft by key (the composer's one explicit discard). */
  discardDraft?(key: DraftKey): Promise<void>;
};
