import { bigserial, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Audit log: studio shape minus org/ip/user-agent, with no FKs so rows
// survive account deletion. Append-only is enforced by 02b (0005).
// Studio actor CHECKs are not copied: that vocabulary is studio-specific,
// ours is owned by plan 10.

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorType: text("actor_type").notNull(),
  actorUserId: text("actor_user_id"),
  actorLabel: text("actor_label"),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  data: jsonb("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
