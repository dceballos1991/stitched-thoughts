import { describe, expect, it } from "vitest";
import { buildHeaders, contentSecurityPolicy } from "./security-headers";

function ruleFor(source: string, env?: Parameters<typeof buildHeaders>[0]) {
  return buildHeaders(env).find((rule) => rule.source === source);
}

function header(rule: { headers: { key: string; value: string }[] } | undefined, key: string) {
  return rule?.headers.find((entry) => entry.key === key)?.value;
}

describe("contentSecurityPolicy (report-only staging, S7)", () => {
  it("is strict without nonces and allows only Turnstile plus the continue hash", () => {
    const csp = contentSecurityPolicy({});
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com 'sha256-");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com");
    expect(csp).toContain("img-src 'self' blob: data:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("nonce-");
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("ingest.sentry.io");
  });

  it("adds the Sentry ingest origin only when a DSN parses", () => {
    const withDsn = contentSecurityPolicy({
      sentryDsn: "https://abc123@o450.ingest.sentry.io/0",
    });
    expect(withDsn).toContain("connect-src 'self' https://o450.ingest.sentry.io");
    expect(contentSecurityPolicy({ sentryDsn: "not a url" })).not.toContain("connect-src 'self' ");
  });

  it("allows eval only in development", () => {
    expect(contentSecurityPolicy({ isDev: true })).toContain("'unsafe-eval'");
  });
});

describe("buildHeaders", () => {
  it("puts the sitewide security set first and never an enforcing CSP", () => {
    const rules = buildHeaders({});
    expect(rules[0]?.source).toBe("/(.*)");
    const sitewide = rules[0]?.headers ?? [];
    const byKey = new Map(sitewide.map((entry) => [entry.key, entry.value]));
    expect(byKey.get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    expect(byKey.get("X-Content-Type-Options")).toBe("nosniff");
    expect(byKey.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(byKey.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=(), payment=()",
    );
    expect(byKey.get("X-Frame-Options")).toBe("DENY");
    expect(byKey.get("Content-Security-Policy-Report-Only")).toContain("default-src 'self'");
    expect(byKey.has("Content-Security-Policy")).toBe(false);
    expect(byKey.has("X-Robots-Tag")).toBe(false);
  });

  it("never stamps X-Robots-Tag (the proxy owns it per request)", () => {
    for (const rule of buildHeaders({})) {
      expect(header(rule, "X-Robots-Tag")).toBeUndefined();
    }
  });

  it("keeps the private-route no-store/no-referrer rules after the sitewide rule", () => {
    const search = ruleFor("/search", {});
    expect(header(search, "Cache-Control")).toBe("private, no-store");
    expect(header(search, "Referrer-Policy")).toBe("no-referrer");
    expect(header(ruleFor("/search/:path*", {}), "Cache-Control")).toBe("private, no-store");
    expect(header(ruleFor("/me", {}), "Cache-Control")).toBe("private, no-store");
    expect(header(ruleFor("/me/:path*", {}), "Cache-Control")).toBe("private, no-store");
    expect(header(ruleFor("/sign-in/continue", {}), "Referrer-Policy")).toBe("no-referrer");
    const sources = buildHeaders({}).map((rule) => rule.source);
    expect(sources.indexOf("/(.*)")).toBeLessThan(sources.indexOf("/search"));
    expect(sources.indexOf("/(.*)")).toBeLessThan(sources.indexOf("/sign-in/continue"));
  });

  it("caches the legal pages publicly for one hour", () => {
    for (const source of ["/safety", "/privacy", "/terms"]) {
      expect(header(ruleFor(source, {}), "Cache-Control")).toBe("public, max-age=3600");
    }
  });
});
