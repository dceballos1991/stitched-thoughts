import { createHash, createHmac, randomUUID } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  betterAuth,
  type BetterAuthOptions,
  type DBAdapter,
  type Where,
} from "better-auth";
import { magicLink } from "better-auth/plugins/magic-link";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import { createDbClient, getDbClientFromEnv } from "@/db/client";
import {
  accounts,
  passkeys,
  sessions,
  users,
  verifications,
} from "@/db/schema/auth";
import { truncateToMinute } from "@/lib/time";
import {
  domainSubject,
  ipSubject,
  rateLimitAllow,
  rateLimitRecord,
} from "@/lib/rate-limit";
import { canonicalEmail } from "./canonical-email";
import { assertFakeTransportAllowed, createFakeMailer } from "./fake-mailer";
import { rewriteMagicLinkUrl } from "./magic-link-continue";
import type { Mailer } from "./mailer-contract";
import { turnstileConfigured, verifyTurnstile } from "./turnstile";

// Better Auth wiring (D-20..D-23): magic link only (5-minute hashed
// tokens, sign-up rides the link), optional passkey enrolment,
// email+password disabled, 30-day sessions with a 5-minute cookie
// cache, secure cookies tied to the base URL, and no ip/user-agent
// written anywhere (the columns do not exist; the adapter wrapper
// strips those fields). The wrapper below also owns the plan-03
// adapter rules: canonical email at storage and lookup (lookup goes
// through restricted.user_by_email — app_runtime holds no SELECT on
// user.email), minute-truncated auth timestamps so the 02a CHECKs
// hold (expires_at deadlines untouched), and session.token stored
// as the sha256 hex the 02b definers join on.

export const MAGIC_LINK_TTL_MS = 300_000;

const PLACEHOLDER_DATABASE_URL =
  "postgres://placeholder:placeholder@127.0.0.1:5432/stitched_thoughts";

const modelSchema = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
  passkey: passkeys,
};

export const authSql: Sql = process.env.DATABASE_URL?.trim()
  ? getDbClientFromEnv().sql
  : createDbClient(PLACEHOLDER_DATABASE_URL).sql;

const authDb = drizzle(authSql, { schema: modelSchema });

/** Stored session tokens are sha256 hex (64 lowercase chars). */
export const STORED_SESSION_TOKEN_RE = /^[a-f0-9]{64}$/;

/**
 * The value stored in session.token for a presented token: the raw
 * bearer (32-char generated token) hashes to sha256 hex; a value that
 * already is the stored hash (the cookie carries the stored form —
 * see wrapAuthAdapter) passes through unchanged.
 */
export function toStoredSessionToken(token: string): string {
  if (STORED_SESSION_TOKEN_RE.test(token)) return token;
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Client IP for rate subjects: first x-forwarded-for hop, else
 * x-real-ip, else "unknown" (shared hashed bucket, still bounded). */
export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
}

// --- mailer selection -------------------------------------------------

// Plan 12 swaps the production factory below to createResendMailer
// (named post-merge patch, one line + import). Until then the
// production branch delegates via a lazy import and fails loudly.

async function loadProductionMailer(): Promise<Mailer> {
  const specifier: string = "@/lib/email/mailer";
  try {
    const mod = (await import(/* turbopackIgnore: true */ specifier)) as {
      createResendMailer?: () => Mailer;
    };
    if (mod.createResendMailer) return mod.createResendMailer();
  } catch {
    // Fall through to the explicit error below.
  }
  throw new Error("production mailer is not wired yet (plan 12).");
}

const lazyResendMailer: Mailer = {
  async sendMagicLink(input) {
    return (await loadProductionMailer()).sendMagicLink(input);
  },
  async sendPasskeyNotice(input) {
    return (await loadProductionMailer()).sendPasskeyNotice(input);
  },
  async sendOwnerRevealAlert(input) {
    return (await loadProductionMailer()).sendOwnerRevealAlert(input);
  },
};

export function createAuthMailer(): Mailer {
  if (process.env.MAIL_TRANSPORT === "fake") {
    assertFakeTransportAllowed({ RESEND_API_KEY: process.env.RESEND_API_KEY });
    return createFakeMailer();
  }
  return lazyResendMailer;
}

// Eager: a fake+production-key misconfiguration throws at auth init.
const mailerSingleton: Mailer = createAuthMailer();

export function getMailer(): Mailer {
  return mailerSingleton;
}

// --- magic-link send sequence ----------------------------------------

/** HMAC-SHA256 hex of the canonical email under EMAIL_HMAC_KEY (the
 * plan-12 suppression/log keying). Without a configured key (dev
 * only) falls back to a plain sha256 so the suppressed-path log row
 * still has a stable, email-free key. */
export function emailHmac(canonical: string): string {
  const key = process.env.EMAIL_HMAC_KEY?.trim();
  if (key) {
    return createHmac("sha256", key).update(canonical, "utf8").digest("hex");
  }
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

async function writeSuppressedMagicLog(
  canonical: string,
  rawToken: string,
): Promise<void> {
  const hmac = emailHmac(canonical);
  const dedupeKey = `magic:${hmac}:${createHash("sha256").update(rawToken, "utf8").digest("hex")}`;
  await authSql`
    insert into email_log (template_key, dedupe_key, email_hmac, status, attempts, sent_at, created_at)
    values ('magic-link', ${dedupeKey}, ${hmac}, 'suppressed', 1, null, ${truncateToMinute(new Date()).toISOString()}::timestamptz)
    on conflict (dedupe_key) do nothing
  `;
}

async function lookupBanned(canonical: string): Promise<boolean> {
  const found = await authSql<{ id: string }[]>`
    select id from restricted.user_by_email(${canonical}) limit 1
  `;
  const userId = found[0]?.id;
  if (!userId) return false;
  const profiles = await authSql<{ status: string }[]>`
    select status from writer_profiles where user_id = ${userId} limit 1
  `;
  return profiles[0]?.status === "banned";
}

async function scheduleAfter(task: () => Promise<void>): Promise<void> {
  try {
    const { after } = await import("next/server");
    after(task);
  } catch {
    // Outside a Next request scope (tests, server API calls) run the
    // sequence inline so sends still complete and stay observable.
    await task();
  }
}

type SendMagicLinkData = {
  email: string;
  url: string;
  token: string;
  metadata?: Record<string, unknown>;
};

async function handleSendMagicLink(
  data: SendMagicLinkData,
  ctx?: unknown,
): Promise<void> {
  const canonical = canonicalEmail(data.email);
  const url = rewriteMagicLinkUrl(data.url);
  const endpointCtx = ctx as
    | { headers?: Headers; request?: Request }
    | undefined;
  const ip = getClientIp(
    endpointCtx?.headers ?? endpointCtx?.request?.headers ?? new Headers(),
  );
  const ipSubj = ipSubject(ip);

  // Synchronous pre-response: record the IP attempt and check the
  // success buckets (full → suppressed path, identical response).
  let suppressed = false;
  const ipAllowed = await rateLimitAllow("magic-link-ip", ipSubj, authSql);
  await rateLimitRecord("magic-link-ip", ipSubj, authSql);
  if (!ipAllowed) {
    suppressed = true;
  } else {
    const emailOk = await rateLimitAllow("magic-link-email", canonical, authSql);
    const cohortIpOk = await rateLimitAllow("cohort-signup-ip", ipSubj, authSql);
    const cohortDomOk = await rateLimitAllow(
      "cohort-signup-domain",
      domainSubject(canonical),
      authSql,
    );
    if (!emailOk || !cohortIpOk || !cohortDomOk) suppressed = true;
  }
  if (!suppressed) {
    suppressed = await lookupBanned(canonical);
  }
  if (!suppressed && turnstileConfigured()) {
    const token =
      typeof data.metadata?.turnstileToken === "string"
        ? data.metadata.turnstileToken
        : "";
    if (!(await verifyTurnstile(token))) suppressed = true;
  }

  // The send itself (and, on the suppressed path, the same-shape log
  // write) runs after the response; success buckets record only on
  // sent:true.
  await scheduleAfter(async () => {
    if (suppressed) {
      await writeSuppressedMagicLog(canonical, data.token);
      return;
    }
    const result = await getMailer().sendMagicLink({ to: canonical, url });
    if (result.sent) {
      await rateLimitRecord("magic-link-email", canonical, authSql);
      await rateLimitRecord("cohort-signup-ip", ipSubj, authSql);
      await rateLimitRecord(
        "cohort-signup-domain",
        domainSubject(canonical),
        authSql,
      );
    }
  });
}

// --- adapter wrapper --------------------------------------------------
//
// Wraps the drizzle adapter: canonicalises user.email on create and
// on lookup (lookup by email goes through restricted.user_by_email —
// app_runtime has no SELECT on user.email, so user reads by id use
// the granted columns only and carry email:"" unless the caller's
// own recent session resolves it through restricted.my_email()),
// truncates createdAt/updatedAt writes to the minute, stores
// session.token as its sha256 hex, strips ipAddress/userAgent, and
// stamps passkey.last_used_at (the plugin schema has no such field,
// so it is written with raw SQL after the adapter write). Joins are
// stripped before the inner adapter and attached here, because the
// factory's fallback join would otherwise select user.email
// directly.

type AdapterData = Record<string, unknown>;
type WhereEntry = Where;

function mapTokenValue(value: Where["value"]): Where["value"] {
  if (typeof value === "string") return toStoredSessionToken(value);
  if (Array.isArray(value)) {
    return value.map((item) =>
      typeof item === "string" ? toStoredSessionToken(item) : item,
    ) as Where["value"];
  }
  return value;
}

function transformWhere(
  model: string,
  where: WhereEntry[] | undefined,
): WhereEntry[] | undefined {
  if (!where) return where;
  return where.map((entry) => {
    let value: Where["value"] = entry.value;
    if (model === "session" && entry.field === "token") {
      value = mapTokenValue(value);
    }
    if (model === "user" && entry.field === "email" && typeof value === "string") {
      value = canonicalEmail(value);
    }
    return value === entry.value ? entry : { ...entry, value };
  });
}

function truncateDates(data: AdapterData): AdapterData {
  const out = { ...data };
  for (const key of ["createdAt", "updatedAt"]) {
    const value = out[key];
    if (value instanceof Date) out[key] = truncateToMinute(value);
  }
  return out;
}

function stripSessionFields(data: AdapterData): AdapterData {
  const out = { ...data };
  delete out.ipAddress;
  delete out.userAgent;
  return out;
}

function whereValue(where: WhereEntry[] | undefined, field: string): unknown {
  return where?.find((entry) => entry.field === field)?.value;
}

function matchesWhere(row: AdapterData, where: WhereEntry[]): boolean {
  return where.every((entry) => {
    const actual = row[entry.field];
    const operator = entry.operator ?? "eq";
    if (operator === "in" && Array.isArray(entry.value)) {
      return entry.value.some((value) => value === actual);
    }
    return entry.value === actual;
  });
}

type UserModelRow = {
  id: string;
  name: string | null;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function mapUserRow(row: {
  id: string;
  name: string | null;
  email?: string | null;
  email_verified: boolean;
  image: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}): UserModelRow {
  return {
    id: row.id,
    name: row.name ?? "",
    email: row.email ?? "",
    emailVerified: row.email_verified,
    image: row.image,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

async function fetchUserByEmail(canonical: string): Promise<UserModelRow | null> {
  const rows = await authSql<
    {
      id: string;
      name: string | null;
      email: string;
      email_verified: boolean;
      image: string | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    select id, name, email, email_verified, image, created_at, updated_at
    from restricted.user_by_email(${canonical})
    limit 1
  `;
  const row = rows[0];
  return row ? mapUserRow(row) : null;
}

async function fetchUserById(id: string): Promise<UserModelRow | null> {
  const rows = await authSql<
    {
      id: string;
      name: string | null;
      email_verified: boolean;
      image: string | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    select id, name, email_verified, image, created_at, updated_at
    from "user" where id = ${id} limit 1
  `;
  const row = rows[0];
  return row ? mapUserRow(row) : null;
}

/** Best-effort own-email resolution for session payloads: the
 * my_email definer answers only inside the caller's recent-auth
 * window and only for the session the GUC names. Failures (stale
 * session, no GUC match) leave email:"". */
async function enrichUserEmail(
  user: UserModelRow,
  storedToken: string | undefined,
): Promise<UserModelRow> {
  if (!storedToken || user.email !== "") return user;
  try {
    const email = await authSql.begin(async (tx) => {
      await tx`select set_config('app.session_token_hash', ${storedToken}, true)`;
      const rows = await tx<{ my_email: string | null }[]>`
        select restricted.my_email() as my_email
      `;
      return rows[0]?.my_email ?? null;
    });
    if (email) return { ...user, email };
  } catch {
    // Stale or unknown session: email stays "".
  }
  return user;
}

async function selectUsersByGrantedColumns(): Promise<UserModelRow[]> {
  const rows = await authSql<
    {
      id: string;
      name: string | null;
      email_verified: boolean;
      image: string | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    select id, name, email_verified, image, created_at, updated_at
    from "user" order by created_at asc limit 1000
  `;
  return rows.map(mapUserRow);
}

async function findUser(
  where: WhereEntry[],
): Promise<UserModelRow | null> {
  const email = whereValue(where, "email");
  if (typeof email === "string") {
    const user = await fetchUserByEmail(canonicalEmail(email));
    if (!user) return null;
    return matchesWhere(user, where) ? user : null;
  }
  const id = whereValue(where, "id");
  if (typeof id === "string") {
    const user = await fetchUserById(id);
    if (!user) return null;
    return matchesWhere(user, where) ? user : null;
  }
  const all = await selectUsersByGrantedColumns();
  return all.find((user) => matchesWhere(user, where)) ?? null;
}

type UserRowCols = {
  id: string;
  name: string | null;
  email_verified: boolean;
  image: string | null;
  created_at: string | Date;
  updated_at: string | Date;
};

/**
 * Raw user INSERT (the drizzle adapter's RETURNING * would select
 * the email column app_runtime cannot read). The returned row is
 * assembled with the canonical email the caller supplied.
 */
async function createUserRaw(data: AdapterData): Promise<AdapterData> {
  const id = typeof data.id === "string" ? data.id : randomUUID();
  const email = typeof data.email === "string" ? canonicalEmail(data.email) : "";
  const createdAt =
    data.createdAt instanceof Date
      ? truncateToMinute(data.createdAt)
      : truncateToMinute(new Date());
  const updatedAt =
    data.updatedAt instanceof Date
      ? truncateToMinute(data.updatedAt)
      : createdAt;
  const rows = await authSql<UserRowCols[]>`
    insert into "user" (id, name, email, email_verified, image, created_at, updated_at)
    values (${id}, ${typeof data.name === "string" ? data.name : null},
            ${email}, ${data.emailVerified === true},
            ${typeof data.image === "string" ? data.image : null},
            ${createdAt.toISOString()}::timestamptz,
            ${updatedAt.toISOString()}::timestamptz)
    returning id, name, email_verified, image, created_at, updated_at
  `;
  const row = rows[0];
  return {
    id,
    name: row?.name ?? "",
    email,
    emailVerified: row?.email_verified ?? data.emailVerified === true,
    image: row?.image ?? null,
    createdAt: row ? new Date(row.created_at) : createdAt,
    updatedAt: row ? new Date(row.updated_at) : updatedAt,
  };
}

/** Raw user UPDATE by id over the granted columns only (see
 * createUserRaw for why the adapter path cannot be used). */
async function updateUserRaw(
  data: AdapterData,
  where: WhereEntry[],
): Promise<AdapterData | null> {
  const id = whereValue(where, "id");
  if (typeof id !== "string") return null;
  const assignments = [];
  if (typeof data.name === "string") assignments.push(authSql`name = ${data.name}`);
  if (typeof data.emailVerified === "boolean") {
    assignments.push(authSql`email_verified = ${data.emailVerified}`);
  }
  if (data.image === null || typeof data.image === "string") {
    assignments.push(authSql`image = ${data.image}`);
  }
  if (data.updatedAt instanceof Date) {
    assignments.push(
      authSql`updated_at = ${truncateToMinute(data.updatedAt).toISOString()}::timestamptz`,
    );
  }
  if (assignments.length === 0) {
    const existing = await fetchUserById(id);
    return existing;
  }
  let setFragment = assignments[0];
  for (const assignment of assignments.slice(1)) {
    setFragment = authSql`${setFragment}, ${assignment}`;
  }
  const rows = await authSql<UserRowCols[]>`
    update "user" set ${setFragment}
    where id = ${id}
    returning id, name, email_verified, image, created_at, updated_at
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    ...mapUserRow(row),
    email: typeof data.email === "string" ? canonicalEmail(data.email) : "",
  };
}

async function stampPasskeyLastUsed(id: string): Promise<void> {
  await authSql`
    update passkey set last_used_at = ${truncateToMinute(new Date()).toISOString()}::timestamptz
    where id = ${id}
  `;
}

type JoinConfigLike = Record<string, { relation?: string } | undefined>;

function wrapAuthAdapter(
  inner: DBAdapter<BetterAuthOptions>,
): DBAdapter<BetterAuthOptions> {
  const attachUserJoins = async (
    user: UserModelRow,
    join: JoinConfigLike,
  ): Promise<AdapterData> => {
    const out: AdapterData = { ...user };
    for (const joinModel of Object.keys(join)) {
      if (joinModel === "session" || joinModel === "account" || joinModel === "passkey") {
        const rows = await inner.findMany({
          model: joinModel,
          where: [{ field: "userId", value: user.id }],
        });
        out[joinModel] = rows;
      }
    }
    return out;
  };

  const attachSessionUser = async (
    base: AdapterData,
    token: string | undefined,
  ): Promise<AdapterData> => {
    const userId = base.userId;
    if (typeof userId !== "string") return base;
    const user = await fetchUserById(userId);
    if (!user) return { ...base, user: null };
    const enriched = await enrichUserEmail(user, token);
    return { ...base, user: enriched };
  };

  const prepareCreateData = (model: string, data: AdapterData): AdapterData => {
    let out = truncateDates(data);
    if (model === "session") {
      out = stripSessionFields(out);
      if (typeof out.token === "string") {
        out = { ...out, token: toStoredSessionToken(out.token) };
      }
    }
    if (model === "user" && typeof out.email === "string") {
      out = { ...out, email: canonicalEmail(out.email) };
    }
    return out;
  };

  const prepareUpdateData = (model: string, data: AdapterData): AdapterData => {
    let out = truncateDates(data);
    if (model === "session") {
      out = stripSessionFields(out);
      if (typeof out.token === "string") {
        out = { ...out, token: toStoredSessionToken(out.token) };
      }
    }
    if (model === "user") {
      out = { ...out };
      delete out.email;
    }
    return out;
  };

  type CreateArgs = {
    model: string;
    data: AdapterData;
    select?: string[];
    forceAllowId?: boolean;
  };
  type FindOneArgs = {
    model: string;
    modelKey?: string;
    where: WhereEntry[];
    select?: string[];
    join?: JoinConfigLike;
  };
  type FindManyArgs = {
    model: string;
    modelKey?: string;
    where?: WhereEntry[];
    sortBy?: { field: string; direction?: string };
    limit?: number;
    offset?: number;
    select?: string[];
    join?: JoinConfigLike;
  };
  type CountArgs = { model: string; modelKey?: string; where?: WhereEntry[] };
  type UpdateArgs = {
    model: string;
    modelKey?: string;
    where: WhereEntry[];
    update: AdapterData;
  };
  type UpdateManyArgs = {
    model: string;
    modelKey?: string;
    where?: WhereEntry[];
    update: AdapterData;
  };
  type DeleteArgs = { model: string; modelKey?: string; where: WhereEntry[] };
  type DeleteManyArgs = {
    model: string;
    modelKey?: string;
    where?: WhereEntry[];
  };

  const wrapped = {
    ...inner,
    async create(args: CreateArgs) {
      const data = prepareCreateData(args.model, args.data);
      if (args.model === "user") {
        return (await createUserRaw(data)) as never;
      }
      const result = (await inner.create({
        ...args,
        data,
      } as never)) as AdapterData | null;
      if (args.model === "passkey" && typeof result?.id === "string") {
        await stampPasskeyLastUsed(result.id);
      }
      return result as never;
    },
    async findOne(args: FindOneArgs) {
      const where = transformWhere(args.model, args.where) ?? [];
      if (args.model === "user") {
        const user = await findUser(where);
        if (!user) return null;
        const shaped: AdapterData = args.join
          ? await attachUserJoins(user, args.join)
          : user;
        return shaped as never;
      }
      if (args.join && Object.keys(args.join).length > 0) {
        const base = (await inner.findOne({
          ...args,
          where,
          join: undefined,
        } as never)) as AdapterData | null;
        if (!base) return null;
        if ("user" in args.join) {
          const token = whereValue(where, "token");
          return (await attachSessionUser(
            base,
            typeof token === "string" ? token : undefined,
          )) as never;
        }
        return base as never;
      }
      return (await inner.findOne({
        ...args,
        where,
      } as never)) as never;
    },
    async findMany(args: FindManyArgs) {
      const where = transformWhere(args.model, args.where);
      if (args.model === "user") {
        const email = whereValue(where, "email");
        let users: UserModelRow[];
        if (typeof email === "string") {
          const user = await fetchUserByEmail(canonicalEmail(email));
          users = user && matchesWhere(user, where ?? []) ? [user] : [];
        } else {
          users = (await selectUsersByGrantedColumns()).filter((user) =>
            matchesWhere(user, where ?? []),
          );
        }
        const offset = args.offset ?? 0;
        const limit = args.limit ?? 100;
        const page = users.slice(offset, offset + limit);
        if (!args.join) return page as never;
        return (await Promise.all(
          page.map((user) => attachUserJoins(user, args.join as JoinConfigLike)),
        )) as never;
      }
      const rows = (await inner.findMany({
        ...args,
        where,
        join: undefined,
      } as never)) as AdapterData[];
      if (!args.join || !("user" in args.join) || args.model !== "session") {
        return rows as never;
      }
      return (await Promise.all(
        rows.map((row) => attachSessionUser(row, undefined)),
      )) as never;
    },
    async count(args: CountArgs) {
      const where = transformWhere(args.model, args.where);
      if (args.model === "user") {
        const email = whereValue(where, "email");
        if (typeof email === "string") {
          const user = await fetchUserByEmail(canonicalEmail(email));
          return user && matchesWhere(user, where ?? []) ? 1 : 0;
        }
        const all = await selectUsersByGrantedColumns();
        return all.filter((user) => matchesWhere(user, where ?? [])).length;
      }
      return (await inner.count({ ...args, where } as never)) as never;
    },
    async update(args: UpdateArgs) {
      const where = transformWhere(args.model, args.where) ?? [];
      const data = prepareUpdateData(args.model, args.update);
      if (args.model === "user" && typeof whereValue(where, "id") === "string") {
        return (await updateUserRaw(data, where)) as never;
      }
      const result = (await inner.update({
        ...args,
        where,
        update: data,
      } as never)) as AdapterData | null;
      if (
        args.model === "passkey" &&
        "counter" in data &&
        typeof result?.id === "string"
      ) {
        await stampPasskeyLastUsed(result.id);
      }
      return result as never;
    },
    async updateMany(args: UpdateManyArgs) {
      const where = transformWhere(args.model, args.where);
      const data = prepareUpdateData(args.model, args.update);
      return (await inner.updateMany({
        ...args,
        where,
        update: data,
      } as never)) as never;
    },
    async delete(args: DeleteArgs) {
      const where = transformWhere(args.model, args.where) ?? [];
      return (await inner.delete({ ...args, where } as never)) as never;
    },
    async deleteMany(args: DeleteManyArgs) {
      const where = transformWhere(args.model, args.where);
      return (await inner.deleteMany({ ...args, where } as never)) as never;
    },
  };
  return wrapped as unknown as DBAdapter<BetterAuthOptions>;
}

const baseURL =
  process.env.BETTER_AUTH_URL?.trim() || "http://localhost:3000";

const drizzleCreator = drizzleAdapter(authDb, {
  provider: "pg",
  schema: modelSchema,
});

function databaseCreator(options: BetterAuthOptions) {
  return wrapAuthAdapter(drizzleCreator(options));
}

export const auth = betterAuth({
  appName: "Stitched Thoughts",
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET?.trim() || undefined,
  database: databaseCreator,
  emailAndPassword: { enabled: false },
  user: {
    changeEmail: { enabled: false },
    deleteUser: { enabled: false },
  },
  session: {
    expiresIn: 30 * 86_400,
    updateAge: 86_400,
    freshAge: 600,
    cookieCache: { enabled: true, maxAge: 300 },
  },
  // Our own buckets (rate-limit.ts) govern every auth path with
  // identical responses; the built-in limiter is off so its 429s can
  // never leak existence.
  rateLimit: { enabled: false },
  advanced: {
    database: { validateSchema: false, joins: false },
    defaultCookieAttributes: { httpOnly: true, sameSite: "lax", path: "/" },
  },
  plugins: [
    magicLink({
      expiresIn: MAGIC_LINK_TTL_MS / 1000,
      storeToken: "hashed",
      disableSignUp: false,
      rateLimit: { window: 60, max: 100_000 },
      sendMagicLink: handleSendMagicLink,
    }),
    passkey({
      rpName: "Stitched Thoughts",
      // The plugin field is credentialID; our drizzle prop (02a) is
      // credentialId. Map it so adapter writes validate.
      schema: { passkey: { fields: { credentialID: "credentialId" } } },
    }),
  ],
});

export function getAuth() {
  return auth;
}

export type AuthInstance = typeof auth;
