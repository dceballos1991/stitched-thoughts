"use client";
// The ONLY file outside src/sim that imports it. Swap createSimClient for the real client later.
import { useEffect, useState, type ReactNode } from "react";
import { StitchedProvider } from "@/data/provider";
import { createSimClient, type SimClient } from "@/sim/client";
import { SimPanel } from "@/sim/panel";
import { Toaster } from "@/ui";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState<SimClient>(() => createSimClient());

  useEffect(() => {
    client.hydrate();
    return () => client.dispose();
  }, [client]);

  return (
    <StitchedProvider client={client}>
      <Toaster>
        {children}
        <SimPanel />
      </Toaster>
    </StitchedProvider>
  );
}
