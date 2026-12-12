// No `server-only` import yet: vitest imports this module directly
// (same precedent as src/db/client.ts). WP-B adds it with the real
// registry if its tests mock `server-only` instead.
import type { Env } from "@/lib/env";
import type { ModelId, Moderator } from "./moderate";

// Model registry (plan 20, M11) — WP-A STUB. WP-B owns this file: the
// registry maps each `ModelId` to an AI SDK factory plus per-vendor
// shaping, and this module becomes the only importer of `ai` and
// `@ai-sdk/*`. Until then every id resolves to unavailable (no
// moderator), which callers treat as moderation off / fail-open.

export type ModelPrice = {
  /** USD per token. */
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
};

export type ModelRegistryEntry = {
  id: ModelId;
  price: ModelPrice;
};

/** Stub registry: no ids adopted yet. WP-B fills from env-selected ids. */
export const MODEL_REGISTRY: ReadonlyMap<ModelId, ModelRegistryEntry> =
  new Map();

export function resolveModelEntry(
  id: ModelId | undefined,
): ModelRegistryEntry | null {
  if (!id) return null;
  return MODEL_REGISTRY.get(id) ?? null;
}

/**
 * Stub: builds no moderator (returns null = unavailable/off). WP-B
 * reads the provider keys from `env` here — keys are read only in this
 * module, from `getEnv()` values handed in by callers.
 */
export function createModeratorFromEnv(_env: Env): Moderator | null {
  void _env;
  return null;
}
