import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";
import { countForText, penNameSkeleton } from "../src/domain/rules";

// Deterministic preview fixtures (plan 16, E43). Inserts fixture-*
// writers/threads through the branch owner URL in CI only. The target
// guard refuses production hosts by construction: an exact production
// host/URL match, a production-looking host pattern, a missing
// SEED_FIXTURES=1 opt-in, or a confirm-host mismatch all abort before
// any connection is opened. Fixture accounts are content only: they
// carry no account/session rows, so nobody can sign in as them.
export const FIXTURE_AT_ISO = "2026-01-01T12:00:00Z";

export interface FixtureTargetEnv {
  seedFixtures?: string;
  confirmHost?: string;
  productionHost?: string;
  productionUrl?: string;
}

function envFromProcess(): FixtureTargetEnv {
  return {
    seedFixtures: process.env.SEED_FIXTURES,
    confirmHost: process.env.SEED_FIXTURES_CONFIRM_HOST,
    productionHost: process.env.PRODUCTION_DATABASE_HOST,
    productionUrl: process.env.PRODUCTION_DATABASE_URL,
  };
}

const PRODUCTION_HOST_PATTERN = /(^|[-.])prod(uction)?([-.]|$)/i;

function hostnameOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("seed-fixtures: database URL is not a valid URL.");
  }
  if (!parsed.hostname) {
    throw new Error("seed-fixtures: database URL has no host.");
  }
  return parsed.hostname.toLowerCase();
}

/** Throws unless the target is an explicitly confirmed non-production host. */
export function assertFixtureTargetAllowed(
  databaseUrl: string,
  env: FixtureTargetEnv = envFromProcess(),
): string {
  const host = hostnameOf(databaseUrl);
  const productionHost = env.productionHost?.trim().toLowerCase();
  if (productionHost && host === productionHost) {
    throw new Error(
      "seed-fixtures: refusing to seed the production database host.",
    );
  }
  if (env.productionUrl?.trim()) {
    let productionUrlHost: string | null = null;
    try {
      productionUrlHost = hostnameOf(env.productionUrl.trim()).toLowerCase();
    } catch {
      productionUrlHost = null;
    }
    if (productionUrlHost && host === productionUrlHost) {
      throw new Error(
        "seed-fixtures: refusing to seed the production database host.",
      );
    }
  }
  if (PRODUCTION_HOST_PATTERN.test(host)) {
    throw new Error(
      "seed-fixtures: refusing to seed a production-looking host. Point SEED fixtures at a preview branch only (docs/DEPLOY.md).",
    );
  }
  if (env.seedFixtures?.trim() !== "1") {
    throw new Error(
      "seed-fixtures: set SEED_FIXTURES=1 to confirm this target is a throwaway preview branch.",
    );
  }
  if (env.confirmHost?.trim().toLowerCase() !== host) {
    throw new Error(
      "seed-fixtures: set SEED_FIXTURES_CONFIRM_HOST to the exact target hostname to confirm the preview branch.",
    );
  }
  return host;
}

interface FixtureWriter {
  userId: string;
  email: string;
  penName: string;
  threadsStitched: number;
}

const FIXTURE_WRITERS: FixtureWriter[] = [
  {
    userId: "fixture-writer-1",
    email: "fixture-writer-1@example.invalid",
    penName: "fixture-one",
    threadsStitched: 1,
  },
  {
    userId: "fixture-writer-2",
    email: "fixture-writer-2@example.invalid",
    penName: "fixture-two",
    threadsStitched: 1,
  },
];

const HAND_A1 = "10000000-0000-4000-8000-000000000001";
const HAND_A2 = "10000000-0000-4000-8000-000000000002";
const HAND_B1 = "10000000-0000-4000-8000-000000000003";
const THREAD_A = "20000000-0000-4000-8000-000000000001";
const THREAD_B = "20000000-0000-4000-8000-000000000002";
const STITCH_A1 = "30000000-0000-4000-8000-000000000001";
const STITCH_A2 = "30000000-0000-4000-8000-000000000002";
const STITCH_B1 = "30000000-0000-4000-8000-000000000003";

function stitchCounts(text: string): {
  wordCount: number;
  graphemeCount: number;
  countUnit: string;
} {
  const counted = countForText(text);
  return {
    wordCount: counted.unit === "word" ? counted.words : 0,
    graphemeCount: counted.graphemes,
    countUnit: counted.unit,
  };
}

const TEXT_A1 = "fixture opening stitch one";
const TEXT_A2 = "fixture anonymous reply here";
const TEXT_B1 = "fixture second opening line";

export interface SeedFixturesSummary {
  writers: number;
  threads: number;
  stitches: number;
  hands: number;
}

/** Idempotent fixture insert (ON CONFLICT DO NOTHING throughout). */
export async function seedFixtures(
  sql: Sql,
  atIso: string = FIXTURE_AT_ISO,
): Promise<SeedFixturesSummary> {
  const countsA1 = stitchCounts(TEXT_A1);
  const countsA2 = stitchCounts(TEXT_A2);
  const countsB1 = stitchCounts(TEXT_B1);
  const wordTotalA =
    (countsA1.countUnit === "word" ? countsA1.wordCount : 0) +
    (countsA2.countUnit === "word" ? countsA2.wordCount : 0);
  const charTotalA =
    (countsA1.countUnit === "char" ? countsA1.graphemeCount : 0) +
    (countsA2.countUnit === "char" ? countsA2.graphemeCount : 0);
  const wordTotalB = countsB1.countUnit === "word" ? countsB1.wordCount : 0;
  const charTotalB = countsB1.countUnit === "char" ? countsB1.graphemeCount : 0;

  await sql.begin(async (tx) => {
    for (const writer of FIXTURE_WRITERS) {
      await tx`
        INSERT INTO "user" (id, name, email, email_verified, image, created_at, updated_at)
        VALUES (${writer.userId}, ${writer.penName}, ${writer.email}, true, null, ${atIso}, ${atIso})
        ON CONFLICT (id) DO NOTHING`;
      await tx`
        INSERT INTO writer_profiles (
          user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
          current_hand_mark_id, timezone, status, role, terms_version,
          age_attested_at, legal_hold_at, threads_stitched, kept_count,
          tz_changed_at, created_at, updated_at)
        VALUES (
          ${writer.userId}, ${writer.penName}, ${penNameSkeleton(writer.penName)},
          ${["en"]}, 'named', null, 'UTC', 'active', 'writer', 'fixture-v1',
          ${atIso}, null, ${writer.threadsStitched}, 0, null, ${atIso}, ${atIso})
        ON CONFLICT (user_id) DO NOTHING`;
    }
    await tx`
      INSERT INTO restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx) VALUES
        (${THREAD_A}, ${HAND_A1}, 'fixture-writer-1', 1, 0),
        (${THREAD_A}, ${HAND_A2}, 'fixture-writer-2', 2, 1),
        (${THREAD_B}, ${HAND_B1}, 'fixture-writer-2', 1, 0)
      ON CONFLICT DO NOTHING`;
    await tx`
      INSERT INTO threads (
        id, form, title, lang, seed_word, opener_hand_id, stitch_count,
        word_count, char_count, keep_count, bucket, rank_score, rank_band,
        rank_dirty, last_stitch_at, knotted_at, hidden_at, created_at)
      VALUES
        (${THREAD_A}, 'story', 'fixture opening', 'en', null, ${HAND_A1}, 2,
         ${wordTotalA}, ${charTotalA}, 0, 'just-opened', 0, 0, true,
         ${atIso}, null, null, ${atIso}),
        (${THREAD_B}, 'story', 'fixture second thread', 'en', null, ${HAND_B1}, 1,
         ${wordTotalB}, ${charTotalB}, 0, 'just-opened', 0, 0, true,
         ${atIso}, null, null, ${atIso})
      ON CONFLICT (id) DO NOTHING`;
    // NOT EXISTS guards (not ON CONFLICT) keep re-runs idempotent:
    // the stitch insert guard fires BEFORE INSERT, ahead of any
    // conflict check, and would reject an already-seeded hand.
    await tx`
      INSERT INTO stitches (
        id, thread_id, hand_id, seq, signature, display_pen_name,
        hand_mark_id, text, word_count, grapheme_count, count_unit,
        created_at, hidden_at)
      SELECT ${STITCH_A1}, ${THREAD_A}, ${HAND_A1}, 1, 'named', 'fixture-one', null,
         ${TEXT_A1}, ${countsA1.wordCount}, ${countsA1.graphemeCount}, ${countsA1.countUnit},
         ${atIso}, null
      WHERE NOT EXISTS (SELECT 1 FROM stitches WHERE id = ${STITCH_A1})`;
    await tx`
      INSERT INTO stitches (
        id, thread_id, hand_id, parent_stitch_id, seq, signature,
        display_pen_name, hand_mark_id, text, word_count, grapheme_count,
        count_unit, created_at, hidden_at)
      SELECT ${STITCH_A2}, ${THREAD_A}, ${HAND_A2}, ${STITCH_A1}, 2, 'anonymous', null, null,
         ${TEXT_A2}, ${countsA2.wordCount}, ${countsA2.graphemeCount}, ${countsA2.countUnit},
         ${atIso}, null
      WHERE NOT EXISTS (SELECT 1 FROM stitches WHERE id = ${STITCH_A2})`;
    await tx`
      INSERT INTO stitches (
        id, thread_id, hand_id, seq, signature, display_pen_name,
        hand_mark_id, text, word_count, grapheme_count, count_unit,
        created_at, hidden_at)
      SELECT ${STITCH_B1}, ${THREAD_B}, ${HAND_B1}, 1, 'named', 'fixture-two', null,
         ${TEXT_B1}, ${countsB1.wordCount}, ${countsB1.graphemeCount}, ${countsB1.countUnit},
         ${atIso}, null
      WHERE NOT EXISTS (SELECT 1 FROM stitches WHERE id = ${STITCH_B1})`;
    await tx`
      INSERT INTO restricted.author_links (stitch_id, writer_id, client_mutation_id, created_at) VALUES
        (${STITCH_A1}, 'fixture-writer-1', 'fixture-a1', ${atIso}),
        (${STITCH_A2}, 'fixture-writer-2', 'fixture-a2', ${atIso}),
        (${STITCH_B1}, 'fixture-writer-2', 'fixture-b1', ${atIso})
      ON CONFLICT DO NOTHING`;
  });

  const writerRows = (await sql`
    SELECT count(*)::int AS n FROM writer_profiles
    WHERE user_id IN ('fixture-writer-1', 'fixture-writer-2')`) as unknown as {
    n: number;
  }[];
  const threadRows = (await sql`
    SELECT count(*)::int AS n FROM threads WHERE id IN (${THREAD_A}, ${THREAD_B})
  `) as unknown as { n: number }[];
  const stitchRows = (await sql`
    SELECT count(*)::int AS n FROM stitches
    WHERE id IN (${STITCH_A1}, ${STITCH_A2}, ${STITCH_B1})
  `) as unknown as { n: number }[];
  const handRows = (await sql`
    SELECT count(*)::int AS n FROM restricted.hand_links
    WHERE hand_id IN (${HAND_A1}, ${HAND_A2}, ${HAND_B1})
  `) as unknown as { n: number }[];
  return {
    writers: writerRows[0]?.n ?? 0,
    threads: threadRows[0]?.n ?? 0,
    stitches: stitchRows[0]?.n ?? 0,
    hands: handRows[0]?.n ?? 0,
  };
}

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "seed-fixtures: DATABASE_MIGRATION_URL (or DATABASE_URL) is required.",
    );
  }
  return url;
}

async function main(): Promise<void> {
  const url = ownerUrl();
  assertFixtureTargetAllowed(url);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const summary = await seedFixtures(sql);
    console.log(
      `seed-fixtures: ok (writers ${summary.writers}, threads ${summary.threads}, stitches ${summary.stitches}, hands ${summary.hands})`,
    );
  } finally {
    await sql.end().catch(() => undefined);
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return fileURLToPath(import.meta.url) === resolve(entry);
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
