import { z } from "zod";
import type { LifecycleStream } from "@/domain/types";

// Every variable name is forward-declared here (plan 01, E13). Later plans
// consume these names; none edits this file or `.env.example`.

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

const MIN_SECRET_LENGTH = 32;

export function isPlaceholderSecret(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.startsWith("replace-with-") ||
    trimmed.startsWith("placeholder") ||
    trimmed === "changeme" ||
    trimmed === "example"
  );
}

function secretString(name: string) {
  return z
    .string()
    .trim()
    .min(
      MIN_SECRET_LENGTH,
      `${name} must be at least ${MIN_SECRET_LENGTH} characters.`,
    )
    .refine(
      (value) => !isPlaceholderSecret(value),
      `${name} must not be a placeholder value.`,
    );
}

function optionalSecretString(name: string) {
  return secretString(name).optional();
}

function postgresUrl(name: string) {
  return z
    .string()
    .trim()
    .refine(
      (value) =>
        value.startsWith("postgres://") || value.startsWith("postgresql://"),
      `${name} must be a postgres URL.`,
    );
}

export const envSchema = z.object({
  DATABASE_URL: postgresUrl("DATABASE_URL").optional(),
  DATABASE_MIGRATION_URL: postgresUrl("DATABASE_MIGRATION_URL").optional(),
  MODERATOR_DATABASE_URL: postgresUrl("MODERATOR_DATABASE_URL").optional(),
  BETTER_AUTH_SECRET: optionalSecretString("BETTER_AUTH_SECRET"),
  CRON_SECRET: z.string().trim().min(1).optional(),
  RESEND_API_KEY: z.string().trim().min(1).optional(),
  RESEND_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
  EMAIL_HMAC_KEY: optionalSecretString("EMAIL_HMAC_KEY"),
  FEED_ORDER_SECRET: optionalSecretString("FEED_ORDER_SECRET"),
  FOUNDER_ALERT_EMAIL: z
    .string()
    .trim()
    .refine(
      (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
      "FOUNDER_ALERT_EMAIL must be an email address.",
    )
    .optional(),
  TURNSTILE_SECRET_KEY: z.string().trim().min(1).optional(),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().trim().min(1).optional(),
  POSTHOG_API_KEY: z.string().trim().min(1).optional(),
  POSTHOG_HOST: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      "POSTHOG_HOST must be an http(s) URL.",
    )
    .default(DEFAULT_POSTHOG_HOST),
  SENTRY_DSN: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      "SENTRY_DSN must be an http(s) URL.",
    )
    .optional(),
  // Public-by-design mirror of SENTRY_DSN for browser bundles
  // (seo-c, Q7): only NEXT_PUBLIC_* values inline into client code,
  // and the lazy client init keys off it. Same value as SENTRY_DSN.
  NEXT_PUBLIC_SENTRY_DSN: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      "NEXT_PUBLIC_SENTRY_DSN must be an http(s) URL.",
    )
    .optional(),
  MAIL_TRANSPORT: z.enum(["fake", "resend"]).optional(),
  NEXT_PUBLIC_ENABLE_SIM: z.literal("1").optional(),
  // AI moderation (plan 20, M11): every name optional; unset
  // MODERATION_MODEL_T1 means moderation is off. Parsed leniently by the
  // helpers below — an invalid mode or budget never fails boot.
  MODERATION_MODEL_T1: z.string().trim().min(1).optional(),
  MODERATION_MODEL_T2: z.string().trim().min(1).optional(),
  MODERATION_MODE: z.string().trim().optional(),
  MODERATION_MONTHLY_BUDGET_USD: z.string().trim().optional(),
  ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
  OPENAI_API_KEY: z.string().trim().min(1).optional(),
  DEEPINFRA_API_KEY: z.string().trim().min(1).optional(),
  GROQ_API_KEY: z.string().trim().min(1).optional(),
  MISTRAL_API_KEY: z.string().trim().min(1).optional(),
  META_API_KEY: z.string().trim().min(1).optional(),
  OPENROUTER_API_KEY: z.string().trim().min(1).optional(),
  // Lifecycle email (plan 21, D-54, G2/G3/G5): every name optional and
  // leniently parsed. Unset LIFECYCLE_EMAIL_ENABLED means no lifecycle
  // mail sends anywhere; the consent ledger and preference centre
  // still work. Transactional mail is unaffected by all of these.
  LIFECYCLE_EMAIL_ENABLED: z.string().trim().optional(),
  LIFECYCLE_LINE_ENABLED: z.string().trim().optional(),
  LIFECYCLE_DIGEST_ENABLED: z.string().trim().optional(),
  LIFECYCLE_INVITES_ENABLED: z.string().trim().optional(),
  LIFECYCLE_BOUND_MONTH_ENABLED: z.string().trim().optional(),
  LIFECYCLE_PRODUCT_NOTES_ENABLED: z.string().trim().optional(),
  LIFECYCLE_FROM: z.string().trim().min(1).optional(),
  LIFECYCLE_REPLY_TO: z.string().trim().min(1).optional(),
  LIFECYCLE_POSTAL_ADDRESS: z.string().trim().optional(),
  LIFECYCLE_LOCALES: z.string().trim().optional(),
  LIFECYCLE_CRON_GRANULARITY: z.string().trim().optional(),
  LIFECYCLE_TOKEN_SECRET: optionalSecretString("LIFECYCLE_TOKEN_SECRET"),
});

/** Placeholder lifecycle sender (G3): the founder's DNS step replaces it via env. */
export const DEFAULT_LIFECYCLE_FROM =
  "Stitched Thoughts <letters@mail.stitchedthoughts.com>";

/** Master lifecycle switch (G2): enabled only on the exact value "1". */
export function lifecycleEnabledOf(env: Env): boolean {
  return env.LIFECYCLE_EMAIL_ENABLED === "1";
}

const LIFECYCLE_STREAM_ENV_KEYS: Record<LifecycleStream, string> = {
  line: "LIFECYCLE_LINE_ENABLED",
  digest: "LIFECYCLE_DIGEST_ENABLED",
  invites: "LIFECYCLE_INVITES_ENABLED",
  "bound-month": "LIFECYCLE_BOUND_MONTH_ENABLED",
  "product-notes": "LIFECYCLE_PRODUCT_NOTES_ENABLED",
};

/**
 * One stream's kill switch (G2): the master switch must be on and
 * the stream's own switch must not be exactly "0" (unset = enabled).
 */
export function lifecycleStreamEnabledOf(
  env: Env,
  stream: LifecycleStream,
): boolean {
  if (!lifecycleEnabledOf(env)) return false;
  const key = LIFECYCLE_STREAM_ENV_KEYS[stream] as keyof Env;
  return env[key] !== "0";
}

/** Locales lifecycle templates may send in (G5): default English only. */
export function lifecycleLocalesOf(env: Env): string[] {
  const raw = env.LIFECYCLE_LOCALES;
  if (!raw) return ["en"];
  const locales = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== "");
  return locales.length > 0 ? locales : ["en"];
}

/** Scheduler granularity (G4): "hourly" only on the exact value (Vercel Pro). */
export function lifecycleGranularityOf(env: Env): "daily" | "hourly" {
  return env.LIFECYCLE_CRON_GRANULARITY === "hourly" ? "hourly" : "daily";
}

/** Lifecycle From address (G3): env value or the placeholder default. */
export function lifecycleFromOf(env: Env): string {
  return env.LIFECYCLE_FROM?.trim() || DEFAULT_LIFECYCLE_FROM;
}

/** `enforce` only on the exact value; absent/invalid ⇒ `observe` (M8). */
export function moderationModeOf(env: Env): "observe" | "enforce" {
  return env.MODERATION_MODE === "enforce" ? "enforce" : "observe";
}

/** Monthly budget in USD, or null when unset/invalid (alarm disabled). */
export function moderationBudgetUsdOf(env: Env): number | null {
  const raw = env.MODERATION_MONTHLY_BUDGET_USD;
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export type Env = z.infer<typeof envSchema>;

// Production fail-closed set: names only, never values, in errors.
const REQUIRED_IN_PRODUCTION = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "CRON_SECRET",
] as const;

type RawEnv = Record<string, string | undefined>;

function stripEmptyValues(input: RawEnv): RawEnv {
  const cleaned: RawEnv = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value.trim() !== "") {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export function parseEnv(input: RawEnv = process.env): Env {
  const parsed = envSchema.safeParse(stripEmptyValues(input));
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "Environment configuration is invalid.";
    throw new Error(message);
  }

  if (input.NODE_ENV === "production") {
    const missing = REQUIRED_IN_PRODUCTION.filter(
      (name) => !parsed.data[name],
    );
    if (missing.length > 0) {
      throw new Error(
        `Missing required production environment: ${missing.join(", ")}.`,
      );
    }
  }

  return parsed.data;
}

export function getEnv(): Env {
  return parseEnv(process.env);
}
