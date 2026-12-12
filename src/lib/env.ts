import { z } from "zod";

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
});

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
