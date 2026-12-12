// Provider selection (plan 14b binding addition A, D-43): the
// SERVER decides which client runs. The root layout reads the
// backend env and passes the mode to Providers as a prop; the
// client never probes /api/health and never falls back to the
// simulator once http mode is chosen — with backend env set, a
// failing health check or request shows the normal offline/error
// states instead (D-43). The demo flag and the demo host are the
// only routes to the simulator beside a missing DATABASE_URL.
export type ClientMode = "http" | "sim";

export type ClientModeEnv = {
  DATABASE_URL?: string;
  NEXT_PUBLIC_ENABLE_SIM?: string;
};

export function resolveClientMode(
  env: ClientModeEnv,
  host?: string | null,
): ClientMode {
  if (env.NEXT_PUBLIC_ENABLE_SIM === "1") {
    return "sim";
  }
  // Hostnames are case-insensitive: `DEMO.example` is the demo host
  // too (review P5). The port suffix never affects the prefix.
  if (
    host !== undefined &&
    host !== null &&
    host.trim().toLowerCase().startsWith("demo.")
  ) {
    return "sim";
  }
  const databaseUrl = env.DATABASE_URL?.trim() ?? "";
  return databaseUrl !== "" ? "http" : "sim";
}
