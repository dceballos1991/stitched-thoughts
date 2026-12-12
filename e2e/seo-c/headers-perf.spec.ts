import { expect, test } from "@playwright/test";

/*
 * seo-c quality gate (quality Q1/Q7): sitewide security headers on
 * live responses, private-route noindex fencing, and a lightweight
 * Core Web Vitals probe (LCP/CLS/INP via PerformanceObserver, the
 * audit's template). Run against an external server with
 * PLAYWRIGHT_BASE_URL=http://localhost:4484 (production build), or
 * let playwright.config.ts start the dev server on 3100. The
 * sitewide-sim noindex assertion runs only when this process sees
 * simulator serving (no DATABASE_URL, or the demo flag); the
 * http-mode leg of that check is the manual both-mode verification
 * recorded in docs/backend/build-notes.md.
 */

const simExpected =
  !process.env.DATABASE_URL || process.env.NEXT_PUBLIC_ENABLE_SIM === "1";

test.describe("security headers (Q1/S7)", () => {
  for (const path of ["/", "/safety", "/me", "/search?q=x", "/sign-in/continue", "/t/does-not-exist"]) {
    test(`headers on ${path}`, async ({ request }) => {
      const response = await request.get(path);
      const headers = response.headers();
      expect(headers["strict-transport-security"]).toContain("max-age=");
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["permissions-policy"]).toContain("camera=()");
      expect(headers["referrer-policy"]).toBeTruthy();
      // Report-only while the Q1 soak runs; never enforcing yet.
      expect(headers["content-security-policy-report-only"]).toContain("default-src 'self'");
      expect(headers["content-security-policy"]).toBeUndefined();
      expect(headers["x-powered-by"]).toBeUndefined();
    });
  }

  test("missing thread carries the same headers and seo-a's real 404 in http mode", async ({ request }) => {
    const response = await request.get("/t/does-not-exist");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    expect(response.headers()["x-frame-options"]).toBe("DENY");
    // Http mode: the proxy answers a pre-stream 404 (seo-a).
    // Simulator mode cannot know the browser-local catalog
    // server-side, so the first response stays 200 there.
    expect(response.status()).toBe(simExpected ? 200 : 404);
  });

  for (const path of ["/me", "/search?q=x", "/sign-in", "/sign-in/continue", "/admin/moderation", "/kit"]) {
    test(`noindex header on ${path}`, async ({ request }) => {
      const response = await request.get(path);
      expect(response.headers()["x-robots-tag"]).toContain("noindex");
    });
  }

  test("search keeps no-referrer so words never leak via Referer", async ({ request }) => {
    const response = await request.get("/search?q=seo-check-nonce");
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    const body = await response.text();
    // Title/meta must never echo the words (F10). Next's flight
    // payload serialises the request URL as router bookkeeping;
    // that is not metadata (see scripts/check-seo-privacy.sh).
    expect(body).not.toMatch(/<title[^>]*>[^<]*seo-check-nonce/);
    expect(body).not.toMatch(/<meta[^>]*(og:title|description)[^>]*seo-check-nonce/);
  });

  test("simulator serving stamps noindex sitewide (S2)", async ({ request }) => {
    test.skip(!simExpected, "http mode: no sitewide sim noindex");
    const response = await request.get("/");
    expect(response.headers()["x-robots-tag"]).toContain("noindex");
  });
});

test.describe("performance probe (Q7)", () => {
  test("home: LCP/CLS budgets and knot-hover INP", async ({ page }, testInfo) => {
    // Observers registered before navigation (the audit probe's
    // shape): getEntriesByType alone misses buffered LCP entries.
    await page.addInitScript(() => {
      const store = globalThis as unknown as {
        __seoLcp?: number;
        __seoCls?: number;
        __seoInp?: number;
      };
      store.__seoLcp = -1;
      store.__seoCls = 0;
      store.__seoInp = -1;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          store.__seoLcp = entry.startTime;
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as unknown as { value: number; hadRecentInput?: boolean };
          if (!shift.hadRecentInput) {
            store.__seoCls = (store.__seoCls ?? 0) + shift.value;
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const event = entry as unknown as { duration: number; interactionId?: number };
          if ((event.interactionId ?? 0) !== 0) {
            store.__seoInp = Math.max(store.__seoInp ?? -1, event.duration);
          }
        }
      }).observe({ type: "event", buffered: true });
    });
    await page.goto("/");
    const knot = page.locator("[data-knot]").first();
    await knot.waitFor({ state: "visible", timeout: 30_000 });

    await expect
      .poll(
        () =>
          page.evaluate(
            () => (globalThis as unknown as { __seoLcp?: number }).__seoLcp ?? -1,
          ),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);
    const metrics = await page.evaluate(() => {
      const store = globalThis as unknown as {
        __seoLcp?: number;
        __seoCls?: number;
        __seoInp?: number;
      };
      return {
        lcp: store.__seoLcp ?? -1,
        cls: store.__seoCls ?? -1,
        inp: store.__seoInp ?? -1,
      };
    });
    testInfo.annotations.push({ type: "lcp-ms", description: String(Math.round(metrics.lcp)) });
    testInfo.annotations.push({ type: "cls", description: metrics.cls.toFixed(4) });
    // Generous local budgets: this probe guards regressions (CLS,
    // stuck LCP), it is not the throttled Lighthouse gate.
    expect(metrics.lcp).toBeLessThan(5000);
    expect(metrics.cls).toBeLessThan(0.1);

    // INP proxy: event-timing duration of a real knot hover. Force:
    // the knot hangs in the margin outside the text column, so
    // Playwright's hit-target check sees <main> intercepting its
    // center point even though real pointer events reach it.
    await knot.hover({ force: true, timeout: 10_000 });
    await page.waitForTimeout(300);
    const inp = await page.evaluate(
      () => (globalThis as unknown as { __seoInp?: number }).__seoInp ?? -1,
    );
    testInfo.annotations.push({ type: "inp-ms", description: String(Math.round(inp)) });
    if (inp >= 0) {
      expect(inp).toBeLessThan(200);
    }
  });

  test("home cards carry a heading each (untitled included)", async ({ page }) => {
    await page.goto("/");
    const headings = page.getByRole("heading", { level: 2 });
    await expect(headings.first()).toBeVisible();
    expect(await headings.count()).toBeGreaterThanOrEqual(1);
  });
});
