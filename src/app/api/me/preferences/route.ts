// GET/PUT /api/me/preferences (plan 21 WP-D, D-54): the preference
// centre's server surface. Session-derived writer only (requireWriter
// re-reads status fresh; no writer id is taken from the caller), diffs
// routed through WP-A setPreferences via core.ts. Route handlers
// cannot throw StitchedError to a caller, so failures map to JSON:
// 401 signed-out / 403 not-allowed / 400 invalid-preferences or
// 500 unknown, always private and never stored. Works with the
// lifecycle master switch off (G2): consent reads and writes, no
// mail sends here. PUT is canonical; POST is the same handler for
// the claim-screen hook's plain fetch.
import { NextResponse } from "next/server";
import { getDbClientFromEnv } from "@/db/client";
import { errorCode } from "@/data/errors";
import { secGpcFromHeaders } from "@/lib/analytics";
import { requireWriter } from "@/lib/auth/require-writer";
import {
  PreferenceValidationError,
  localeFromAcceptLanguage,
  parsePreferenceSaveBody,
  readPreferences,
  writePreferences,
} from "./core";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

function fail(status: number, code: string): NextResponse {
  return NextResponse.json({ code }, { status, headers: NO_STORE });
}

function mapError(error: unknown): NextResponse {
  if (error instanceof PreferenceValidationError) {
    return fail(400, "invalid-preferences");
  }
  const code = errorCode(error);
  if (code === "signed-out") {
    return fail(401, "signed-out");
  }
  if (code === "not-allowed") {
    return fail(403, "not-allowed");
  }
  return fail(500, "unknown");
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const { sql } = getDbClientFromEnv();
    const writer = await requireWriter(request.headers, sql);
    const prefs = await readPreferences({ sql }, writer.userId);
    return NextResponse.json(prefs, { headers: NO_STORE });
  } catch (error) {
    return mapError(error);
  }
}

async function save(request: Request): Promise<NextResponse> {
  try {
    const { sql } = getDbClientFromEnv();
    const writer = await requireWriter(request.headers, sql);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return fail(400, "invalid-preferences");
    }
    const { prefs, source } = parsePreferenceSaveBody(body);
    const saved = await writePreferences(
      { sql, secGpc: secGpcFromHeaders(request.headers) },
      writer,
      prefs,
      {
        source,
        locale: localeFromAcceptLanguage(
          request.headers.get("accept-language"),
        ),
      },
    );
    return NextResponse.json(saved, { headers: NO_STORE });
  } catch (error) {
    return mapError(error);
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  return save(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return save(request);
}
