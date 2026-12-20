"use client";
// Client selection + demo flag/banner only (plans 14a/14b, D-43).
// The SERVER decides the mode (root layout reads DATABASE_URL and
// passes `mode` down): with backend env set this component runs the
// real HTTP client and NEVER falls back to the simulator — a failed
// health check or request shows the normal offline/error states
// instead. Without backend env (or the demo flag/host) the
// simulator runs exactly as before. The simulator is wired in HERE
// and nowhere else outside src/sim.
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { stopIosFocusZoom } from "./ios-focus-zoom";
import { StitchedProvider, useStitched } from "@/data/provider";
import type { ClientMode } from "@/data/client-mode";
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

/* The sim module import, cached (w5-perf): `preloadSimModule` starts
   the fetch during Providers' first render — while hydration is still
   running — instead of waiting for the post-hydration effect, so the
   chunk download overlaps the remaining hydration work. Only the
   import is cached; each `loadSimClient` still creates a fresh client,
   so the effect's dispose-on-cancel semantics are unchanged. */
let simModulePromise: Promise<typeof import("@/sim/client")> | null = null;

function preloadSimModule(): void {
  if (typeof window === "undefined") {
    return;
  }
  simModulePromise ??= import("@/sim/client");
  void simModulePromise.catch(() => undefined);
}

async function loadSimClient(): Promise<SimClient> {
  const mod = await (simModulePromise ??= import("@/sim/client"));
  return mod.createSimClient();
}

export function Providers({
  mode,
  signupCountry = null,
  children,
}: {
  mode: ClientMode;
  /** W13: server-read `x-vercel-ip-country`, null off-Vercel. */
  signupCountry?: string | null;
  children: ReactNode;
}) {
  const [toaster] = useState<ToasterApi>(() => createToaster());
  // The HTTP client is the instant shell (not ready, nothing fired);
  // it starts only in http mode. In sim mode it is disposed as soon
  // as the simulator chunk lands.
  const [httpClient] = useState(() => makeHttpClient({ autoStart: false, gateUntilStart: true }));
  const [client, setClient] = useState<StitchedClient>(httpClient);
  const [simMode, setSimMode] = useState(false);
  const [demoMode, setDemoMode] = useState(DEMO_FLAG);
  const router = useRouter();
  /* Start the simulator chunk fetch now (w5-perf), during the first
     render rather than the post-hydration effect below; http mode
     never pays for the sim chunk. Idempotent: the import promise is
     cached at module scope. */
  if (mode !== "http") {
    preloadSimModule();
  }

  // iOS zooms in on focusing a field under 16px and stays zoomed,
  // pushing every dialog off the right edge: cap it at the root.
  useEffect(() => {
    stopIosFocusZoom();
  }, []);

  useEffect(() => {
    if (mode === "http") {
      // Backend env is configured (server-decided): run the real
      // client and never fall back, whatever any request does.
      void httpClient.start();
      return;
    }
    let cancelled = false;
    let simClient: SimClient | null = null;
    void (async () => {
      if (DEMO_FLAG || isDemoHost()) {
        setDemoMode(true);
      }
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
      // Warm the search index on idle (perf item 5): pre-folding the
      // sim corpus once, off the first-paint path, so the first
      // keystroke never pays the build. A search opened earlier
      // builds lazily on its first query (same epoch cache).
      const warmSearch = (): void => {
        if (!cancelled) loaded.warmSearchIndex();
      };
      // Keep the thread route chunk warm on idle (w5-perf): one
      // prefetch of the first open snapshot thread pulls the /t/[id]
      // route code (and payload) into the router cache before any tap,
      // even before a thread link scrolls into view. IntentLink's
      // viewport warming covers the rest link by link.
      const warmThreadRoute = (): void => {
        if (cancelled) {
          return;
        }
        const threads = loaded.getSnapshot().threads;
        const first = threads.find((thread) => thread.knottedAt === null) ?? threads[0];
        if (first !== undefined) {
          try {
            // Full kind: the default prefetch would warm only the
            // shared shell, not this thread's segment (w5-perf).
            router.prefetch(`/t/${first.id}`, { kind: "full" });
          } catch {
            // Router unavailable (isolated mounts): link-level warming stands.
          }
        }
      };
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(warmSearch, { timeout: 4000 });
        requestIdleCallback(warmThreadRoute, { timeout: 4000 });
      } else {
        setTimeout(warmSearch, 1200);
        setTimeout(warmThreadRoute, 1200);
      }
    })();
    return () => {
      // Root providers never truly unmount in the app; this cleanup
      // only severs a load superseded by a remount (dev StrictMode),
      // so the started HTTP client is left running.
      cancelled = true;
      simClient?.dispose();
    };
  }, [httpClient, mode, router, toaster]);

  return (
    <StitchedProvider client={client} mode={mode} signupCountry={signupCountry}>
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
