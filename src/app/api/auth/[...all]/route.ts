import { after } from "next/server";
import { getAuth } from "@/lib/auth/core";
import {
  assertRecentAuthForPasskey,
  isPasskeyDeletePath,
  isPasskeyEnrolCommitPath,
  notifyPasskeyChanged,
} from "@/lib/auth/passkey";

// Better Auth catch-all: every /api/auth/* request delegates to the
// auth instance (magic link, session, passkey plugin routes).
// Passkey enrol/delete commits additionally require recent auth
// and fire a post-commit security notice after the response.

export async function GET(request: Request) {
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  const { pathname } = new URL(request.url);
  const enrol = isPasskeyEnrolCommitPath(pathname);
  const removal = isPasskeyDeletePath(pathname);
  if (enrol || removal) {
    try {
      await assertRecentAuthForPasskey(request.headers);
    } catch {
      return Response.json(
        { code: "not-allowed", message: "not-allowed" },
        { status: 403 },
      );
    }
  }
  const response = await getAuth().handler(request);
  if (response.ok && (enrol || removal)) {
    const kind = enrol ? "added" : "removed";
    const headers = request.headers;
    after(async () => {
      await notifyPasskeyChanged(kind, headers);
    });
  }
  return response;
}
