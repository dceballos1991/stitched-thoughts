// Plan 17 case 12 local arm: plan 16's restore-drill preflight run
// against a DEDICATED throwaway cluster (run-redteam.sh phase 2),
// never the shared harness DB — replayRestore's step zero invalidates
// every session globally. Seeds a pre-deletion footprint, proves the
// tombstone export excludes legal holds and live writers, asserts
// failure before replay, replays, then asserts the assert battery
// passes per table. The real Neon PITR drill stays PENDING-FOUNDER
// (docs/DEPLOY.md); a local pass never satisfies case 12 by itself.
// Run: DATABASE_MIGRATION_URL=<owner url> EMAIL_HMAC_KEY=<ephemeral>
//   npx tsx tests/redteam/restore-preflight.ts
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { emailHmacFor } from "../../src/lib/email/suppression";
import {
  assertRestore,
  exportTombstones,
  replayRestore,
  sanitisedDeletedEmail,
} from "../../scripts/restore-drill";

const url = process.env.DATABASE_MIGRATION_URL?.trim();
const hmacKey = process.env.EMAIL_HMAC_KEY?.trim();
if (!url) throw new Error("restore-preflight: DATABASE_MIGRATION_URL required");
if (!hmacKey) throw new Error("restore-preflight: EMAIL_HMAC_KEY required");
const KEY: string = hmacKey;

function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}
const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures.push(name);
}

const sql = postgres(url, { prepare: false, max: 1 });

async function seedUser(id: string, email: string, pen: string, status: string, legalHold: boolean) {
  await sql`
    insert into "user" (id, name, email)
    values (${id}, ${status === "deleted" ? null : "Writer"}, ${email})`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at,
       tz_changed_at, threads_stitched, kept_count, legal_hold_at)
    values (${id}, ${status === "deleted" ? null : pen},
      ${pen.replace(/[^a-z0-9]/g, "").toLowerCase()}, ${status === "deleted" ? [] : ["en"]},
      ${status === "deleted" ? null : "named"},
      ${status === "deleted" ? null : "Europe/London"}, ${status}, 'writer',
      ${status === "deleted" ? null : "v1"},
      ${status === "deleted" ? null : new Date(0).toISOString().slice(0, 10)},
      null, 0, 0, ${legalHold ? new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString() : null})`;
}

async function main(): Promise<void> {
  const nowIso = new Date().toISOString();
  // Already-tombstoned writer (clean) + held tombstone + live writer.
  const doneId = `u-${randomUUID()}`;
  const heldId = `u-${randomUUID()}`;
  const liveId = `u-${randomUUID()}`;
  const otherId = `u-${randomUUID()}`;
  await seedUser(doneId, sanitisedDeletedEmail(doneId), `done${uniq()}`, "deleted", false);
  // A real prod deletion leaves a suppression row (tombstone_self);
  // mirror it so the recreated-suppressions assert can pass.
  await sql`
    insert into email_suppressions (email_hmac, reason, created_at)
    values (${emailHmacFor(sanitisedDeletedEmail(doneId), KEY)}, 'bounce',
            date_trunc('minute', now()))
    on conflict do nothing`;
  await seedUser(heldId, sanitisedDeletedEmail(heldId), `held${uniq()}`, "deleted", true);
  await seedUser(liveId, `live-${uniq()}@example.test`, `livepen${uniq()}`, "active", false);
  await seedUser(otherId, `other-${uniq()}@example.test`, `otherpen${uniq()}`, "active", false);
  const livePen = (await sql`
    select pen_name from writer_profiles where user_id = ${liveId}`) as unknown as {
    pen_name: string;
  }[];
  const penName = livePen[0]?.pen_name ?? "livepen";
  // Live footprint: sessions, account, verification, passkey, mark+pin,
  // threads/links, keeps, follows, blocks, reads, invites, spool, notices.
  for (let i = 0; i < 2; i += 1) {
    await sql`
      insert into "session" (id, user_id, token, expires_at, created_at)
      values (${`s-${randomUUID()}`}, ${liveId},
        ${createHash("sha256").update(randomUUID()).digest("hex")},
        now() + interval '30 days', date_trunc('minute', now()))`;
  }
  await sql`
    insert into "account" (id, account_id, provider_id, user_id)
    values (${`a-${randomUUID()}`}, ${liveId}, 'credential', ${liveId})`;
  await sql`
    insert into verification (id, identifier, value, expires_at)
    values (${`v-${randomUUID()}`}, ${`live-${uniq()}@example.test`}, 'tok',
            now() + interval '1 day')`;
  await sql`
    insert into passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up)
    values (${`p-${randomUUID()}`}, ${'pk-' + uniq()}, ${liveId}, ${'cred-' + uniq()}, 1,
            'single_platform', false)`;
  const markId = randomUUID();
  await sql`
    insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
    values (${markId}, ${liveId}, 1, 10, 10,
            '[[0,0,10,0,10,10,0,10]]'::jsonb, null)`;
  await sql`
    update writer_profiles set current_hand_mark_id = ${markId} where user_id = ${liveId}`;
  const threadId = randomUUID();
  const handId = randomUUID();
  const stitchId = randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id, keep_count)
    values (${threadId}, 'fragment', null, 'en', null, ${handId}, 1)`;
  await sql`
    insert into stitches
      (id, thread_id, hand_id, seq, signature, display_pen_name, hand_mark_id,
       text, word_count, grapheme_count, count_unit, created_at, hidden_at)
    values (${stitchId}, ${threadId}, ${handId}, 1, 'named', ${penName}, ${markId},
      'a live opening that replay must anonymise', 8, 44, 'word',
      date_trunc('minute', now()), null)`;
  await sql`
    insert into restricted.author_links (stitch_id, writer_id)
    values (${stitchId}, ${liveId})`;
  await sql`
    insert into restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
    values (${threadId}, ${handId}, ${liveId}, 1, 0)`;
  await sql`
    insert into keeps (user_id, thread_id) values (${liveId}, ${threadId})`;
  await sql`
    insert into follows (follower_id, following_id)
    values (${liveId}, ${otherId}) on conflict do nothing`;
  await sql`
    insert into thread_blocks (blocker_id, thread_id, hand_id)
    values (${liveId}, ${threadId}, ${handId}) on conflict do nothing`;
  await sql`
    insert into read_markers (user_id, thread_id, last_stitch_id, seq)
    values (${liveId}, ${threadId}, ${stitchId}, 1) on conflict do nothing`;
  await sql`
    insert into invites (thread_id, inviter_id, invitee_id, created_at)
    values (${threadId}, ${liveId}, ${otherId}, date_trunc('minute', now()))`;
  await sql`
    insert into daily_spool (user_id, local_date, unit, units_used)
    values (${liveId}, current_date, 'word', 9)
    on conflict (user_id, local_date, unit) do update set units_used = excluded.units_used`;
  await sql`
    insert into notifications
      (recipient_id, kind, actor_pen_name, stitch_id, thread_id,
       stitch_lead, thread_label, color_seq, read_at, created_at)
    values (${liveId}, 'stitched', ${penName}, ${stitchId}, ${threadId},
            'lead', 'label', 1, null, date_trunc('minute', now()))`;
  await sql`
    insert into reports (reporter_id, stitch_id, hand_mark_id, reason_code, note, status, created_at)
    values (${liveId}, ${stitchId}, null, 'unspecified', null, 'open',
            date_trunc('minute', now()))`;

  // Export: done included, held + live excluded.
  const exported = await exportTombstones(sql);
  const exportedIds = exported.map((r) => r.user_id);
  check("export includes clean tombstone", exportedIds.includes(doneId));
  check("export excludes legal-hold tombstone", !exportedIds.includes(heldId));
  check("export excludes live writer", !exportedIds.includes(liveId));

  // Assert before replay: the live writer fails (footprint present).
  // assertRestore also carries GLOBAL checks (every session and
  // verification invalidated, suppression recreated) that can only
  // pass after step zero, so the clean tombstone is asserted after
  // replay below, not before.
  const liveRow = { user_id: liveId, created_at: nowIso };
  const beforeLive = await assertRestore(sql, [liveRow], { hmacKey: KEY });
  check("assert fails for the live writer before replay", !beforeLive.passed);

  // Replay, then assert everything passes.
  const summary = await replayRestore(sql, [liveRow], { hmacKey: KEY });
  check("replay rebuilt one writer", summary.writersReplayed === 1);
  check("replay invalidated all sessions (step zero)", summary.sessionsInvalidated >= 2,
    `sessions=${summary.sessionsInvalidated}`);
  const afterLive = await assertRestore(sql, [liveRow], { hmacKey: KEY });
  check("assert passes for the replayed writer", afterLive.passed,
    afterLive.checks.filter((c) => c.failures > 0).map((c) => c.name).join(","));
  const afterDone = await assertRestore(sql, exported.filter((r) => r.user_id === doneId), { hmacKey: KEY });
  check("assert passes for the already-deleted writer after replay", afterDone.passed,
    afterDone.checks.filter((c) => c.failures > 0).map((c) => c.name).join(","));
  const sessions = (await sql`select count(*)::int as n from "session"`) as unknown as { n: number }[];
  check("no sessions survive replay", (sessions[0]?.n ?? -1) === 0);
  const stitchRows = (await sql`
    select signature, display_pen_name, hand_mark_id from stitches
    where id = ${stitchId}`) as unknown as {
    signature: string; display_pen_name: string | null; hand_mark_id: string | null;
  }[];
  check("replayed stitch is anonymous with pin cleared",
    stitchRows[0]?.signature === "anonymous" && stitchRows[0]?.hand_mark_id === null);
}

void (async () => {
  try {
    await main();
  } finally {
    await sql.end({ timeout: 2 }).catch(() => undefined);
  }
  if (failures.length > 0) {
    console.error(`restore-preflight: ${failures.length} check(s) failed: ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("restore-preflight: all checks passed");
})();
