import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// Better-auth tables (studio shape minus org/principal columns, plan 02a).
// No ip/user-agent columns (D-21); user.name is NULL-able so the kept,
// scrubbed user row can null it on deletion (02b tombstone_self).
// created_at/updated_at carry minute-truncation CHECKs (R8); expires_at
// deadlines are excluded. session.token stores the sha256 hex of the
// presented bearer token (plan 03 hashes; 02b definers join on it).

const minuteNow = sql`date_trunc('minute', now())`;

export const users = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    uniqueIndex("user_email_unique").on(table.email),
    check(
      "user_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "user_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

export const sessions = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    uniqueIndex("session_token_unique").on(table.token),
    index("session_user_id_idx").on(table.userId),
    check(
      "session_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "session_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

export const accounts = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("account_user_id_idx").on(table.userId),
    uniqueIndex("account_user_id_provider_id_unique").on(
      table.userId,
      table.providerId,
    ),
    index("account_provider_id_account_id_idx").on(
      table.providerId,
      table.accountId,
    ),
    check(
      "account_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "account_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

export const verifications = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("verification_identifier_idx").on(table.identifier),
    check(
      "verification_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "verification_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

// @better-auth/passkey plugin model (pinned 1.7.30, E10) plus last_used_at
// from the plan 02a minimum list (unwritten unless plan 03 maps it).
export const passkeys = pgTable(
  "passkey",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull().default(false),
    transports: text("transports"),
    createdAt: timestamp("created_at", { withTimezone: true }).default(
      minuteNow,
    ),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    aaguid: text("aaguid"),
  },
  (table) => [
    index("passkey_user_id_idx").on(table.userId),
    uniqueIndex("passkey_credential_id_unique").on(table.credentialId),
    check(
      "passkey_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "passkey_last_used_at_minute",
      sql`${table.lastUsedAt} = date_trunc('minute', ${table.lastUsedAt})`,
    ),
  ],
);
