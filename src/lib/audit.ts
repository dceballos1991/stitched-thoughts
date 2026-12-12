import { sql as drizzleSql } from "drizzle-orm";
import type { Sql, TransactionSql } from "postgres";

// Append-only audit inserts (plan 13, D-08/D-45). `app_runtime` holds INSERT
// only on `audit_log` (plan 02b) and there is no org/ip/user-agent anywhere.
// The pairing guard refuses any entry whose `data` names both a writer and
// a stitch: that pairing lives only in the restricted schema.

export interface AuditEntry {
  action: string;
  actorType?: string;
  actorUserId?: string | null;
  actorLabel?: string | null;
  entityType?: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
}

export interface AuditOptions {
  /**
   * Force production behaviour (silent drop with counter) or dev behaviour
   * (throw). Defaults to `NODE_ENV === "production"` read at call time.
   */
  production?: boolean;
}

/** postgres.js client or transaction (callable tagged-template surface). */
export type AuditSqlExecutor = Sql | TransactionSql;

/** Drizzle database or transaction surface. */
export interface AuditDrizzleExecutor {
  execute(query: unknown): Promise<unknown>;
}

export type AuditExecutor = AuditSqlExecutor | AuditDrizzleExecutor;

/**
 * Live counters for observability paths that must stay silent. Mutated by
 * `audit()`; read by tests and any future metrics scrape. Never logged with
 * entry content.
 */
export const observabilityCounters = {
  auditDropped: 0,
};

const WRITER_IDENTITY_KEYS: ReadonlySet<string> = new Set([
  "writerid",
  "userid",
  "penname",
  "email",
]);
const STITCH_ID_KEY = "stitchid";

function hasIdentityValue(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    !(typeof value === "string" && value.trim() === "")
  );
}

function containsPairing(data: Record<string, unknown>): boolean {
  let hasWriterIdentity = false;
  let hasStitchId = false;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      const lowered = key.toLowerCase();
      if (hasIdentityValue(child)) {
        if (WRITER_IDENTITY_KEYS.has(lowered)) hasWriterIdentity = true;
        if (lowered === STITCH_ID_KEY) hasStitchId = true;
      }
      visit(child);
    }
  };
  visit(data);
  return hasWriterIdentity && hasStitchId;
}

/** True when `data` pairs a writer identity with a stitch id (D-08 ban). */
export function isPairedAuditData(
  data: Record<string, unknown>,
): boolean {
  return containsPairing(data);
}

async function insertAuditRow(
  executor: AuditExecutor,
  row: {
    actorType: string;
    actorUserId: string | null;
    actorLabel: string | null;
    action: string;
    entityType: string;
    entityId: string | null;
    data: Record<string, unknown>;
  },
): Promise<void> {
  const dataJson = JSON.stringify(row.data);
  if (typeof executor === "function") {
    const sql = executor as AuditSqlExecutor;
    await sql`
      INSERT INTO audit_log
        (actor_type, actor_user_id, actor_label, action, entity_type, entity_id, data)
      VALUES
        (${row.actorType}, ${row.actorUserId}, ${row.actorLabel}, ${row.action},
         ${row.entityType}, ${row.entityId}, ${dataJson}::jsonb)`;
    return;
  }
  const db = executor as AuditDrizzleExecutor;
  await db.execute(drizzleSql`
    INSERT INTO audit_log
      (actor_type, actor_user_id, actor_label, action, entity_type, entity_id, data)
    VALUES
      (${row.actorType}, ${row.actorUserId}, ${row.actorLabel}, ${row.action},
       ${row.entityType}, ${row.entityId}, ${dataJson}::jsonb)`);
}

/**
 * Append one audit row through the caller's client or transaction, so the
 * insert commits or rolls back with the action it describes (plan 10 hides
 * and role changes; plan 03 timezone changes). Paired entries throw in
 * dev/test; in production they drop silently, bump
 * `observabilityCounters.auditDropped`, and write nothing anywhere — the
 * entry is never logged.
 */
export async function audit(
  executor: AuditExecutor,
  entry: AuditEntry,
  options: AuditOptions = {},
): Promise<void> {
  const data = entry.data ?? {};
  if (containsPairing(data)) {
    const production =
      options.production ?? process.env.NODE_ENV === "production";
    if (!production) {
      throw new Error(
        "Audit entry pairs a writer identity with a stitch id; refusing to write it.",
      );
    }
    observabilityCounters.auditDropped += 1;
    return;
  }

  const actorUserId = entry.actorUserId ?? null;
  const actorType =
    entry.actorType ?? (actorUserId !== null ? "writer" : "system");
  const entityType = entry.entityType ?? actorType;

  await insertAuditRow(executor, {
    actorType,
    actorUserId,
    actorLabel: entry.actorLabel ?? null,
    action: entry.action,
    entityType,
    entityId: entry.entityId ?? null,
    data,
  });
}
