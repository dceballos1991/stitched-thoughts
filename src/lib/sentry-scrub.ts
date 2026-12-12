// Sentry event scrubbing (plan 13, D-45/S22). Pure functions over plain
// event-shaped objects so the server, edge, and client configs share one
// implementation and unit tests never load the SDK. Nothing here may retain
// stitch text, search queries, tokens, emails, pen names, header secrets, or
// exact URLs with query strings.

/** Route prefixes whose client events are dropped wholesale (never sent). */
export const DROPPED_ROUTE_PREFIXES = ["/compose", "/search", "/sign-in"] as const;

/**
 * Object keys removed wherever they appear, matched case-insensitively.
 * `penname`, `handmark`, `mutationid`, and `writerid` are the lowercased
 * forms of the camelCase key names in the plan.
 */
export const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "q",
  "token",
  "email",
  "penname",
  "text",
  "stitch",
  "query",
  "authorization",
  "cookie",
  "credential",
  "handmark",
  "strokes",
  "mutationid",
  "writerid",
  // AI moderation (plan 20 WP-B): prompt/verdict fields can carry stitch
  // text or reviewer notes; lowercased forms of camelCase field names.
  "prompt",
  "systemprompt",
  "verdict",
  "reason",
  "candidatetext",
  "previoustext",
  "priortier1",
]);

/** String values under these keys have their query string and fragment cut. */
const URL_KEYS: ReadonlySet<string> = new Set(["url", "referer", "referrer"]);

type MutableRecord = Record<string, unknown>;

function asRecord(value: unknown): MutableRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as MutableRecord;
}

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase());
}

/** True when `pathname` is one of the wholesale-drop routes (plan globs). */
export function isDroppedRoute(pathnameOrUrl: string): boolean {
  const pathname = pathnameOf(pathnameOrUrl);
  return DROPPED_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/** Pathname portion of a URL or path string; query and fragment never survive. */
export function pathnameOf(pathnameOrUrl: string): string {
  try {
    return new URL(pathnameOrUrl).pathname;
  } catch {
    return pathnameOrUrl.split(/[?#]/)[0] ?? "";
  }
}

/** URL with query string and fragment removed entirely. */
export function stripUrlQuery(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.split(/[?#]/)[0] ?? "";
  }
}

/**
 * Recursively delete sensitive keys and strip query strings from URL-shaped
 * values, in place. Returns the same value for call-site convenience.
 */
export function scrubValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    for (const item of value) {
      scrubValue(item);
    }
    return value;
  }
  const record = asRecord(value);
  if (!record) {
    return value;
  }
  for (const key of Object.keys(record)) {
    if (isSensitiveKey(key)) {
      delete record[key];
      continue;
    }
    const child = record[key];
    if (typeof child === "string" && URL_KEYS.has(key.toLowerCase())) {
      record[key] = stripUrlQuery(child);
    } else {
      scrubValue(child);
    }
  }
  return value;
}

function eventPathname(event: MutableRecord): string | null {
  const request = asRecord(event["request"]);
  const requestUrl = request?.["url"];
  if (typeof requestUrl === "string" && requestUrl !== "") {
    return pathnameOf(requestUrl);
  }
  const contexts = asRecord(event["contexts"]);
  const trace = asRecord(contexts?.["trace"]);
  const traceData = asRecord(trace?.["data"]);
  const traceUrl = traceData?.["url"];
  if (typeof traceUrl === "string" && traceUrl !== "") {
    return pathnameOf(traceUrl);
  }
  return null;
}

function scrubExceptionValues(event: MutableRecord): void {
  const exception = asRecord(event["exception"]);
  const values = exception?.["values"];
  if (!Array.isArray(values)) {
    return;
  }
  for (const entry of values) {
    const record = asRecord(entry);
    if (!record) {
      continue;
    }
    // Code and name only: the captured text of an error routinely embeds
    // emails, stitch text, and SQL parameters, so the type stands in for it.
    const type = record["type"];
    record["value"] = typeof type === "string" && type !== "" ? type : "Error";
    const stacktrace = asRecord(record["stacktrace"]);
    const frames = stacktrace?.["frames"];
    if (Array.isArray(frames)) {
      for (const frame of frames) {
        const frameRecord = asRecord(frame);
        if (!frameRecord) {
          continue;
        }
        // Frame locals can hold stitch text and tokens; frames keep only
        // their location, with any query string cut from the filename.
        delete frameRecord["vars"];
        const filename = frameRecord["filename"];
        if (typeof filename === "string") {
          frameRecord["filename"] = stripUrlQuery(filename);
        }
      }
    }
  }
}

/**
 * Scrub one Sentry event in place and return it, or return null when the
 * event belongs to a wholesale-drop route. Safe to wire directly as
 * `beforeSend`. The generic signature accepts the SDK's event type in the
 * runtime configs while tests pass plain fixtures.
 */
export function scrubSentryEvent<T>(event: T): T | null {
  const record = event as unknown as MutableRecord;
  if (typeof record !== "object" || record === null) {
    return null;
  }

  const pathname = eventPathname(record);
  if (pathname !== null && isDroppedRoute(pathname)) {
    return null;
  }

  // Wholesale removals: extras, breadcrumbs, user identity, and any
  // formatted message can all carry supplied text.
  delete record["extra"];
  delete record["breadcrumbs"];
  delete record["user"];
  delete record["message"];
  delete record["sdkProcessingMetadata"];

  const request = asRecord(record["request"]);
  if (request) {
    delete request["data"];
    delete request["query_string"];
    const url = request["url"];
    if (typeof url === "string") {
      request["url"] = stripUrlQuery(url);
    }
    const headers = asRecord(request["headers"]);
    if (headers) {
      for (const key of Object.keys(headers)) {
        if (isSensitiveKey(key)) {
          delete headers[key];
        }
      }
    }
  }

  scrubExceptionValues(record);

  // Final recursive pass over whatever remains (contexts, tags, request
  // leftovers) so no sensitive key survives at any depth.
  scrubValue(record);
  return event;
}

/** `beforeSend`-shaped adapter: scrubbed event, or null to drop it. */
export function beforeSendSentryEvent<T>(event: T): T | null {
  return scrubSentryEvent(event);
}
