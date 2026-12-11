"use client";

import { notFound } from "next/navigation";
import { useStitched } from "@/data/provider";
import { ThreadView } from "@/features/reading";

export function ThreadPage({ id }: { id: string }) {
  const ready = useStitched((state) => state.ready);
  const thread = useStitched((state) => state.threads.find((t) => t.id === id) ?? null);
  // Before the client is ready the snapshot may be only the server snapshot:
  // render nothing rather than 404ing a thread created this session (flows#1).
  if (!ready) {
    return null;
  }
  if (thread === null) {
    notFound();
  }
  return <ThreadView thread={thread} variant="full" />;
}
