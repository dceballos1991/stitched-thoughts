import { expect, test } from "@playwright/test";

// /sign-in/continue must carry Referrer-Policy: no-referrer so the
// token in the URL never leaks to subresources or analytics
// (D-20). The headers() entry in next.config.ts is plan 14b's
// (plan 03 deliberately does not edit next.config.ts), so this
// assertion is fixme until 14b lands it.

test.fixme(
  "continue page sends Referrer-Policy: no-referrer",
  async ({ request }) => {
    const response = await request.get("/sign-in/continue?token=probe");
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  },
);
