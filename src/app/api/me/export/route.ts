// GET /api/me/export (plan 05): recent-auth data export. Route
// handlers cannot throw StitchedError to a caller, so failures map
// to JSON: 401 signed-out / 403 not-allowed (stale recent-auth).
// The body is always private and never stored.
import { NextResponse } from "next/server";
import { getDbClientFromEnv } from "@/db/client";
import { errorCode } from "@/data/errors";
import { requireRecentAuth } from "@/lib/auth/recent-auth";
import { buildMyExport } from "@/lib/writes/account";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const fresh = await requireRecentAuth(request.headers);
    const { sql } = getDbClientFromEnv();
    const data = await buildMyExport({
      sql,
      writer: { userId: fresh.userId, sessionTokenHash: fresh.sessionTokenHash },
    });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const code = errorCode(error);
    if (code === "signed-out") {
      return NextResponse.json(
        { code: "signed-out" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (code === "not-allowed") {
      return NextResponse.json(
        { code: "not-allowed" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    return NextResponse.json(
      { code: "unknown" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
