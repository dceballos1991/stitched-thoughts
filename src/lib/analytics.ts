import { PostHog } from "posthog-node";
import type { LifecycleStream } from "@/domain/types";
import { DEFAULT_POSTHOG_HOST } from "./env";
import { hourBucket } from "./time";

// Cookieless server-side aggregates (plan 13, D-45/S23). Only the allowlisted
// events below may be sent, every timestamp is overridden to the hour bucket
// so timestamp plus form plus language cannot fingerprint a stitch, and no
// identity of any kind is attached. Producers (plan 05) call this module
// after their transactions commit; nothing else sends analytics. D-54
// (plan 21 WP-G) adds exactly one event here, preference_changed {kind};
// email counters stay in email_log and nightly SQL, never in PostHog.

export type AggregateEventName =
  | "thread_opened"
  | "stitch_published"
  | "thread_knotted"
  | "preference_changed";

export interface ThreadOpenedProps {
  form: string;
  lang: string;
}

export interface StitchPublishedProps {
  signature: "named" | "anonymous";
  form: string;
  lang: string;
  count_bucket: string;
}

export interface ThreadKnottedProps {
  auto: boolean;
}

/**
 * Plan 21 WP-G (D-54/G1): the single PostHog addition for lifecycle
 * email. `kind` is the lifecycle stream whose preference changed, or
 * "pause" for a pause-only change (no stream touched). Email send and
 * click counters never enter PostHog — they stay in email_log and the
 * nightly SQL cohorts (src/lib/metrics/cohorts.ts).
 */
export interface PreferenceChangedProps {
  kind: LifecycleStream | "pause";
}

/** Every `kind` value `PreferenceChangedProps` can carry. */
export const PREFERENCE_CHANGED_KINDS: ReadonlySet<string> = new Set([
  "line",
  "digest",
  "invites",
  "bound-month",
  "product-notes",
  "pause",
]);

export type AggregateProps =
  | ThreadOpenedProps
  | StitchPublishedProps
  | ThreadKnottedProps
  | PreferenceChangedProps;

/** Minimal client surface so tests inject a fake without the SDK. */
export interface AnalyticsClientLike {
  captureImmediate(props: {
    distinctId: string;
    event: string;
    properties: Record<string, unknown>;
    timestamp: Date;
  }): Promise<void>;
  flush(): Promise<void>;
}

export interface TrackAggregateOptions {
  /** Injected client (tests). Defaults to the shared PostHog singleton. */
  client?: AnalyticsClientLike;
  /** True when the request carried `Sec-GPC: 1`; the event is a no-op. */
  secGpc?: boolean;
  /** Clock override for deterministic tests. Defaults to now. */
  now?: Date;
}

const ALLOWED_PROPS: Record<AggregateEventName, ReadonlySet<string>> = {
  thread_opened: new Set(["form", "lang"]),
  stitch_published: new Set(["signature", "form", "lang", "count_bucket"]),
  thread_knotted: new Set(["auto"]),
  preference_changed: new Set(["kind"]),
};

/** Every bucket `countBucket` can return; values above 50 stay in the top one. */
export const COUNT_BUCKETS: ReadonlySet<string> = new Set([
  "1",
  "2-10",
  "11-25",
  "26-50",
]);

// One fixed non-identifying distinct id: aggregates only, no person profile
// is ever created for it (`personProfiles: "never"` below).
const ANONYMOUS_DISTINCT_ID = "anonymous";

/**
 * Map a stitch unit count to its analytics bucket. Plan 05 imports this and
 * keeps no local mapping. Char-mode stitches pass grapheme counts through
 * the same edges.
 */
export function countBucket(count: number): string {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError("countBucket requires a positive integer count.");
  }
  if (count === 1) return "1";
  if (count <= 10) return "2-10";
  if (count <= 25) return "11-25";
  return "26-50";
}

/** True when a `Sec-GPC` header value asks for no tracking. */
export function isSecGpcHeader(value: string | null | undefined): boolean {
  return value?.trim() === "1";
}

/** Read `Sec-GPC` from any Headers-like object (request headers in producers). */
export function secGpcFromHeaders(headers: {
  get(name: string): string | null;
}): boolean {
  return isSecGpcHeader(headers.get("sec-gpc"));
}

function validateProps(
  event: AggregateEventName,
  props: Record<string, unknown>,
): void {
  const allowed = ALLOWED_PROPS[event];
  if (!allowed) {
    throw new Error(`Unknown analytics event: ${String(event)}.`);
  }
  for (const key of Object.keys(props)) {
    if (!allowed.has(key)) {
      throw new Error(
        `Analytics property "${key}" is not allowlisted for ${event}.`,
      );
    }
  }
  for (const key of allowed) {
    if (!(key in props)) {
      throw new Error(`Analytics event ${event} requires property "${key}".`);
    }
  }
  if (event === "thread_knotted") {
    if (typeof props["auto"] !== "boolean") {
      throw new Error("thread_knotted.auto must be a boolean.");
    }
    return;
  }
  if (event === "preference_changed") {
    const kind = props["kind"];
    if (typeof kind !== "string" || !PREFERENCE_CHANGED_KINDS.has(kind)) {
      throw new Error(
        "preference_changed.kind must be a lifecycle stream or \"pause\".",
      );
    }
    return;
  }
  const form = props["form"];
  const lang = props["lang"];
  if (typeof form !== "string" || form === "") {
    throw new Error(`${event}.form must be a non-empty string.`);
  }
  if (typeof lang !== "string" || lang === "") {
    throw new Error(`${event}.lang must be a non-empty string.`);
  }
  if (event === "stitch_published") {
    const signature = props["signature"];
    if (signature !== "named" && signature !== "anonymous") {
      throw new Error('stitch_published.signature must be "named" or "anonymous".');
    }
    const bucket = props["count_bucket"];
    if (typeof bucket !== "string" || !COUNT_BUCKETS.has(bucket)) {
      throw new Error("stitch_published.count_bucket must come from countBucket().");
    }
  }
}

let sharedClient: AnalyticsClientLike | null | undefined;

/**
 * Shared PostHog client, created lazily against `POSTHOG_HOST`. Returns null
 * when `POSTHOG_API_KEY` is unset (dev, previews, simulator) so aggregates
 * become a no-op instead of an error. Cookieless: memory persistence, no
 * geoip, and person profiles never created.
 */
export function getAnalyticsClient(): AnalyticsClientLike | null {
  if (sharedClient !== undefined) {
    return sharedClient;
  }
  const apiKey = process.env.POSTHOG_API_KEY?.trim();
  if (!apiKey) {
    sharedClient = null;
    return sharedClient;
  }
  const host = process.env.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST;
  sharedClient = new PostHog(apiKey, {
    host,
    persistence: "memory",
    disableGeoip: true,
    personProfiles: "never",
  });
  return sharedClient;
}

/** Test seam: replace (or clear, with null) the shared client singleton. */
export function setAnalyticsClientForTests(
  client: AnalyticsClientLike | null,
): void {
  sharedClient = client;
}

/**
 * Send one allowlisted aggregate event. Throws synchronously-shaped errors
 * (as a rejected promise) on any non-allowlisted property so tests and
 * producers fail loudly in development. `Sec-GPC: 1` and a missing API key
 * are silent no-ops. Transport failures are swallowed: aggregates must
 * never fail the publish that already committed.
 */
export async function trackAggregate(
  event: AggregateEventName,
  props: AggregateProps | Record<string, unknown>,
  options: TrackAggregateOptions = {},
): Promise<void> {
  const record = props as Record<string, unknown>;
  validateProps(event, record);

  if (options.secGpc) {
    return;
  }
  const client = options.client ?? getAnalyticsClient();
  if (!client) {
    return;
  }

  const timestamp = hourBucket(options.now ?? new Date());
  try {
    await client.captureImmediate({
      distinctId: ANONYMOUS_DISTINCT_ID,
      event,
      properties: { ...record },
      timestamp,
    });
    await client.flush();
  } catch {
    // Best-effort delivery only; see the doc comment above.
  }
}
