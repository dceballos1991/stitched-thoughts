"use client";
// Client selection + demo flag/banner only (plan 14a, D-43). The
// simulator is wired in HERE and nowhere else outside src/sim:
// selected when NEXT_PUBLIC_ENABLE_SIM === "1" (demo project), on a
// demo host, or when the server reports no DATABASE_URL configured
// (the pre-launch live site, which must keep serving the simulator
// exactly as before). Otherwise the real HTTP client runs and the
// simulator chunk is never loaded.
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { StitchedProvider, useStitched } from "@/data/provider";
import { makeHttpClient } from "@/data/http-client";
import type { StitchedClient } from "@/data/client";
import { SoundProvider, Toaster, createToaster, type ToasterApi } from "@/ui";
import type { SimClient } from "@/sim/client";

/* The simulator panel is a separate chunk, loaded after first paint (perf#11). */
const SimPanel = dynamic(() => import("@/sim/panel").then((mod) => mod.SimPanel), { ssr: false });

const DEMO_FLAG = process.env.NEXT_PUBLIC_ENABLE_SIM === "1";

const PERSISTENCE_COPY: Record<string, string> = {
  "save-failed": "couldn't save on this device.",
  "recovered-backup": "your saved threads couldn't be read. a backup copy was restored.",
  reseeded: "your saved threads couldn't be read. a fresh sheet was started. the old copy is kept on this device.",
};

function isDemoHost(): boolean {
  return typeof window !== "undefined" && window.location.hostname.startsWith("demo.");
}

/** The persistent demo banner (D-43): only on the demo flag/host. */
function DemoBanner() {
  return (
    <p className="border-b border-rule bg-paper-raised px-4 py-2 text-center font-mono text-meta text-ink-soft">
      demo. the writers here are not real writers.
    </p>
  );
}

/**
 * Bridges the live account id into the sound provider (plan 15
 * swap): SoundProvider partitions its setting per account and
 * resets on identity change; omitted/null is the signed-out
 * partition.
 */
function SoundBridge({ children }: { children: ReactNode }) {
  const accountId = useStitched((state) => state.me?.id ?? null);
  return <SoundProvider accountId={accountId}>{children}</SoundProvider>;
}

async function loadSimClient(): Promise<SimClient> {
  const mod = await import("@/sim/client");
  return mod.createSimClient();
}

async function serverHasDatabase(): Promise<boolean> {
  try {
    const response = await fetch("/api/health", {
      credentials: "same-origin",
      signal: AbortSignal.timeout(3000),
    });
    const body = (await response.json().catch(() => null)) as { db?: unknown } | null;
    return body?.db === true;
  } catch {
    return false;
  }
}

export function Providers({ children }: { children: ReactNode }) {
  const [toaster] = useState<ToasterApi>(() => createToaster());
  // The HTTP client is the instant shell (not ready, nothing fired);
  // it starts only once the probe confirms a configured database.
  const [httpClient] = useState(() =>
    makeHttpClient({ autoStart: false }),
  );
  const [client, setClient] = useState<StitchedClient>(httpClient);
  const [simMode, setSimMode] = useState(false);
  const [demoMode, setDemoMode] = useState(DEMO_FLAG);

  useEffect(() => {
    let cancelled = false;
    let simClient: SimClient | null = null;

    const activateSim = async (): Promise<void> => {
      const loaded = await loadSimClient();
      if (cancelled) {
        loaded.dispose();
        return;
      }
      simClient = loaded;
      loaded.setPersistenceHandler((notice) => {
        toaster(PERSISTENCE_COPY[notice] ?? PERSISTENCE_COPY["save-failed"]);
      });
      loaded.hydrate();
      httpClient.dispose();
      setSimMode(true);
      setClient(loaded);
    };

    void (async () => {
      const demo = DEMO_FLAG || isDemoHost();
      if (demo) {
        setDemoMode(true);
        await activateSim();
        return;
      }
      if (await serverHasDatabase()) {
        if (cancelled) return;
        await httpClient.start();
        return;
      }
      // No DATABASE_URL on the server: keep serving the simulator.
      await activateSim();
    })();

    return () => {
      // Root providers never truly unmount in the app; this cleanup
      // only severs a probe/stream superseded by a remount (dev
      // StrictMode), so the started HTTP client is left running.
      cancelled = true;
      simClient?.dispose();
    };
  }, [httpClient, toaster]);

  return (
    <StitchedProvider client={client}>
      <SoundBridge>
        <Toaster toaster={toaster}>
          {demoMode ? <DemoBanner /> : null}
          {children}
          {simMode ? <SimPanel /> : null}
        </Toaster>
      </SoundBridge>
    </StitchedProvider>
  );
}
