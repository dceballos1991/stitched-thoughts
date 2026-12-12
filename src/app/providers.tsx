"use client";
// The ONLY file outside src/sim that imports it. Swap createSimClient for the real client later.
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { StitchedProvider } from "@/data/provider";
import { createSimClient, type SimClient, type SimPersistenceNotice } from "@/sim/client";
import { SoundProvider, Toaster, createToaster, type ToasterApi } from "@/ui";

/* The simulator panel is a separate chunk, loaded after first paint (perf#11). */
const SimPanel = dynamic(() => import("@/sim/panel").then((mod) => mod.SimPanel), { ssr: false });

const PERSISTENCE_COPY: Record<SimPersistenceNotice, string> = {
  "save-failed": "couldn't save on this device.",
  "recovered-backup": "your saved threads couldn't be read. a backup copy was restored.",
  reseeded: "your saved threads couldn't be read. a fresh sheet was started. the old copy is kept on this device.",
};

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState<SimClient>(() => createSimClient());
  const [toaster] = useState<ToasterApi>(() => createToaster());

  useEffect(() => {
    client.setPersistenceHandler((notice) => {
      toaster(PERSISTENCE_COPY[notice]);
    });
    client.hydrate();
    return () => {
      client.setPersistenceHandler(null);
      client.dispose();
    };
  }, [client, toaster]);

  return (
    <StitchedProvider client={client}>
      <SoundProvider>
        <Toaster toaster={toaster} side="top">
          {children}
          <SimPanel />
        </Toaster>
      </SoundProvider>
    </StitchedProvider>
  );
}
