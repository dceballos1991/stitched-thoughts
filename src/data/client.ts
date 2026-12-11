// The one seam between UI and data. The simulator implements it today; a real backend will later.
import type { ClientState, Form, Signature, Stitch, Thread, HandId } from "@/domain/types";

export type StitchedClient = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ClientState;
  getServerSnapshot(): ClientState;

  signIn(input: { penName: string }): Promise<void>;
  signOut(): Promise<void>;

  openThread(input: { form: Form; title: string | null; text: string; signature: Signature }): Promise<Thread>;
  addStitch(input: { threadId: string; text: string; signature: Signature }): Promise<Stitch>;
  knot(threadId: string): Promise<void>;

  toggleKeep(threadId: string): Promise<void>;
  toggleFollow(penName: string): Promise<void>;
  block(input: { threadId: string; hand: HandId }): Promise<void>;
  report(stitchId: string): Promise<void>;
  markNotificationsRead(): Promise<void>;
};
