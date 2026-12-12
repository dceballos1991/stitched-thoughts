"use server";

import { StitchedError } from "@/data/errors";
import { rateLimitAllow, rateLimitRecord } from "@/lib/rate-limit";
import { truncateToMinute } from "@/lib/time";
import { authSql } from "./core";
import {
  isValidTimezone,
  requireWriter,
  setWriterGuc,
} from "./require-writer";

// Timezone change (D-16; this file owns the setTimezone Server
// Action): claimed writers only, at most monthly, audited without
// the timezone value. Claim leaves tz_changed_at NULL so the first
// change is always allowed. The audit write is a direct insert
// into audit_log (plan 13's audit() helper lands in the same wave;
// the swap is noted in build-notes).

export type SetTimezoneInput = { timezone: string };

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

async function resolveHeaders(headers?: Headers): Promise<Headers> {
  if (headers) return headers;
  const { headers: nextHeaders } = await import("next/headers");
  return nextHeaders();
}

export async function setTimezone(
  input: SetTimezoneInput,
  headers?: Headers,
): Promise<void> {
  const resolved = await resolveHeaders(headers);
  const writer = await requireWriter(resolved, authSql);
  const allowed = await rateLimitAllow(
    "set-timezone",
    writer.userId,
    authSql,
  );
  await rateLimitRecord("set-timezone", writer.userId, authSql);
  if (!allowed) throw new StitchedError("rate-limited");
  if (!isValidTimezone(input.timezone)) {
    throw new StitchedError("unknown");
  }
  const rows = await authSql<{ tz_changed_at: Date | null }[]>`
    select tz_changed_at from writer_profiles
    where user_id = ${writer.userId} limit 1
  `;
  const changedAt = rows[0]?.tz_changed_at ?? null;
  if (changedAt && Date.now() - new Date(changedAt).getTime() < THIRTY_DAYS_MS) {
    throw new StitchedError("not-allowed");
  }
  const stamp = truncateToMinute(new Date());
  await authSql.begin(async (tx) => {
    await setWriterGuc(tx, writer.sessionTokenHash);
    await tx`
      update writer_profiles
      set timezone = ${input.timezone}, tz_changed_at = ${stamp.toISOString()}::timestamptz
      where user_id = ${writer.userId}
    `;
    await tx`
      insert into audit_log (actor_type, actor_user_id, action, entity_type, entity_id, data)
      values ('writer', ${writer.userId}, 'set_timezone', 'writer_profile', ${writer.userId}, ${"{}"}::jsonb)
    `;
  });
}
