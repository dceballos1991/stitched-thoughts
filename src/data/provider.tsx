"use client";

import { createContext, use, useSyncExternalStore, type ReactNode } from "react";
import type { ClientState } from "@/domain/types";
import type { StitchedClient } from "./client";

const ClientContext = createContext<StitchedClient | null>(null);

export function StitchedProvider({ client, children }: { client: StitchedClient; children: ReactNode }) {
  return <ClientContext value={client}>{children}</ClientContext>;
}

export function useClient(): StitchedClient {
  const client = use(ClientContext);
  if (!client) throw new Error("useClient outside StitchedProvider");
  return client;
}

export function useStitched<T>(select: (state: ClientState) => T): T {
  const client = useClient();
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getServerSnapshot);
  return select(state);
}
