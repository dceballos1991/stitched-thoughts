"use client";

import { notFound } from "next/navigation";
import { useStitched } from "@/data/provider";
import { ThreadView } from "@/features/reading";

export function ThreadPage({ id }: { id: string }) {
  const thread = useStitched((state) => state.threads.find((t) => t.id === id) ?? null);
  if (thread === null) {
    notFound();
  }
  return <ThreadView thread={thread} variant="full" />;
}
