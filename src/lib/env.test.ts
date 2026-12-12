import { describe, expect, it } from "vitest";
import {
  envSchema,
  lifecycleEnabledOf,
  lifecycleFromOf,
  lifecycleGranularityOf,
  lifecycleLocalesOf,
  lifecycleStreamEnabledOf,
  parseEnv,
} from "./env";

const LONG_SECRET = "x".repeat(40);
const PLACEHOLDER_SECRET = `replace-with-${"x".repeat(40)}`;

const fullValidEnv = {
  DATABASE_URL:
    "postgres://app_runtime:local-only@127.0.0.1:5432/stitched_thoughts",
  DATABASE_MIGRATION_URL:
    "postgres://postgres:local-only@127.0.0.1:5432/stitched_thoughts",
  MODERATOR_DATABASE_URL:
    "postgres://app_moderator:local-only@127.0.0.1:5432/stitched_thoughts",
  BETTER_AUTH_SECRET: LONG_SECRET,
  CRON_SECRET: "cron-local-only",
  RESEND_API_KEY: "re_local_only",
  RESEND_WEBHOOK_SECRET: "whsec_local_only",
  EMAIL_HMAC_KEY: LONG_SECRET,
  FEED_ORDER_SECRET: LONG_SECRET,
  FOUNDER_ALERT_EMAIL: "founder@example.com",
  TURNSTILE_SECRET_KEY: "turnstile-local-only",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site-key-local-only",
  POSTHOG_API_KEY: "phc_local_only",
  SENTRY_DSN: "https://example.invalid/0",
  MAIL_TRANSPORT: "fake",
  NEXT_PUBLIC_ENABLE_SIM: "1",
};

describe("envSchema", () => {
  it("rejects a short BETTER_AUTH_SECRET", () => {
    const parsed = envSchema.safeParse({
      ...fullValidEnv,
      BETTER_AUTH_SECRET: "too-short",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a placeholder BETTER_AUTH_SECRET", () => {
    const parsed = envSchema.safeParse({
      ...fullValidEnv,
      BETTER_AUTH_SECRET: PLACEHOLDER_SECRET,
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a short FEED_ORDER_SECRET", () => {
    const parsed = envSchema.safeParse({
      ...fullValidEnv,
      FEED_ORDER_SECRET: "too-short",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a placeholder FEED_ORDER_SECRET", () => {
    const parsed = envSchema.safeParse({
      ...fullValidEnv,
      FEED_ORDER_SECRET: PLACEHOLDER_SECRET,
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a short EMAIL_HMAC_KEY", () => {
    const parsed = envSchema.safeParse({
      ...fullValidEnv,
      EMAIL_HMAC_KEY: "too-short",
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts the full valid set incl. forward-declared names", () => {
    const parsed = envSchema.safeParse(fullValidEnv);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.MODERATOR_DATABASE_URL).toContain("app_moderator");
      expect(parsed.data.RESEND_WEBHOOK_SECRET).toBe("whsec_local_only");
      expect(parsed.data.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe(
        "site-key-local-only",
      );
      expect(parsed.data.MAIL_TRANSPORT).toBe("fake");
    }
  });

  it("defaults POSTHOG_HOST to PostHog US cloud", () => {
    const parsed = envSchema.safeParse({});
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.POSTHOG_HOST).toBe("https://us.i.posthog.com");
    }
  });
});

describe("parseEnv", () => {
  it("fails closed in production when a required name is missing", () => {
    expect(() =>
      parseEnv({ NODE_ENV: "production", DATABASE_URL: fullValidEnv.DATABASE_URL }),
    ).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("accepts a complete production env", () => {
    const env = parseEnv({ ...fullValidEnv, NODE_ENV: "production" });
    expect(env.BETTER_AUTH_SECRET).toBe(LONG_SECRET);
  });

  it("treats empty values as unset", () => {
    const env = parseEnv({ MAIL_TRANSPORT: "", NEXT_PUBLIC_ENABLE_SIM: "" });
    expect(env.MAIL_TRANSPORT).toBeUndefined();
    expect(env.NEXT_PUBLIC_ENABLE_SIM).toBeUndefined();
  });
});

// Plan 21 WP-A: lifecycle env helpers are lenient by design (G2/G4/G5).
// Unset master switch = no lifecycle sends; invalid values read as
// the safe default, never a boot failure.
describe("lifecycle env helpers (plan 21)", () => {
  it("master switch is off unless exactly '1'", () => {
    expect(lifecycleEnabledOf(parseEnv({}))).toBe(false);
    expect(lifecycleEnabledOf(parseEnv({ LIFECYCLE_EMAIL_ENABLED: "0" }))).toBe(false);
    expect(lifecycleEnabledOf(parseEnv({ LIFECYCLE_EMAIL_ENABLED: "yes" }))).toBe(false);
    expect(lifecycleEnabledOf(parseEnv({ LIFECYCLE_EMAIL_ENABLED: "1" }))).toBe(true);
  });

  it("per-stream switch '0' disables one stream only", () => {
    const env = parseEnv({
      LIFECYCLE_EMAIL_ENABLED: "1",
      LIFECYCLE_DIGEST_ENABLED: "0",
    });
    expect(lifecycleStreamEnabledOf(env, "digest")).toBe(false);
    expect(lifecycleStreamEnabledOf(env, "line")).toBe(true);
    expect(lifecycleStreamEnabledOf(env, "invites")).toBe(true);
  });

  it("per-stream switches stay off while the master switch is off", () => {
    const env = parseEnv({ LIFECYCLE_LINE_ENABLED: "1" });
    expect(lifecycleStreamEnabledOf(env, "line")).toBe(false);
  });

  it("locales default to English and parse a comma list", () => {
    expect(lifecycleLocalesOf(parseEnv({}))).toEqual(["en"]);
    expect(lifecycleLocalesOf(parseEnv({ LIFECYCLE_LOCALES: "en, es ,ja" }))).toEqual([
      "en",
      "es",
      "ja",
    ]);
    expect(lifecycleLocalesOf(parseEnv({ LIFECYCLE_LOCALES: " , " }))).toEqual(["en"]);
  });

  it("granularity is daily unless exactly 'hourly'", () => {
    expect(lifecycleGranularityOf(parseEnv({}))).toBe("daily");
    expect(lifecycleGranularityOf(parseEnv({ LIFECYCLE_CRON_GRANULARITY: "hourly" }))).toBe(
      "hourly",
    );
    expect(lifecycleGranularityOf(parseEnv({ LIFECYCLE_CRON_GRANULARITY: "*/15" }))).toBe(
      "daily",
    );
  });

  it("From falls back to the placeholder sender (G3)", () => {
    expect(lifecycleFromOf(parseEnv({}))).toBe(
      "Stitched Thoughts <letters@mail.stitchedthoughts.com>",
    );
    expect(
      lifecycleFromOf(parseEnv({ LIFECYCLE_FROM: "Letters <letters@mail.example.test>" })),
    ).toBe("Letters <letters@mail.example.test>");
  });
});
