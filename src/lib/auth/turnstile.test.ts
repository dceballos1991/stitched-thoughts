import { describe, expect, it, vi } from "vitest";
import { verifyTurnstile, type TurnstileFetch } from "./turnstile";

function fetchReturning(status: number, body: unknown): TurnstileFetch {
  return vi.fn(async () => ({
    status,
    json: async () => body,
  })) as TurnstileFetch;
}

describe("verifyTurnstile", () => {
  it("returns true only on 200 with success:true", async () => {
    await expect(
      verifyTurnstile("tok", {
        secret: "s3cr3t",
        fetchFn: fetchReturning(200, { success: true }),
      }),
    ).resolves.toBe(true);
  });

  it("returns false on success:false", async () => {
    await expect(
      verifyTurnstile("tok", {
        secret: "s3cr3t",
        fetchFn: fetchReturning(200, { success: false }),
      }),
    ).resolves.toBe(false);
  });

  it("returns false on non-200", async () => {
    await expect(
      verifyTurnstile("tok", {
        secret: "s3cr3t",
        fetchFn: fetchReturning(500, { success: true }),
      }),
    ).resolves.toBe(false);
  });

  it("returns false on network rejection and abort", async () => {
    const rejecting = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as TurnstileFetch;
    await expect(
      verifyTurnstile("tok", { secret: "s3cr3t", fetchFn: rejecting }),
    ).resolves.toBe(false);
    const aborting = vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    }) as unknown as TurnstileFetch;
    await expect(
      verifyTurnstile("tok", { secret: "s3cr3t", fetchFn: aborting }),
    ).resolves.toBe(false);
  });

  it("returns false without a token or a secret, without fetching", async () => {
    const fetchFn = fetchReturning(200, { success: true });
    await expect(
      verifyTurnstile("", { secret: "s3cr3t", fetchFn }),
    ).resolves.toBe(false);
    await expect(
      verifyTurnstile("tok", { secret: "", fetchFn }),
    ).resolves.toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("posts secret and response to the siteverify endpoint", async () => {
    const fetchFn = vi.fn(async (_url: string, init: { body: URLSearchParams }) => ({
      status: 200,
      json: async () => ({ success: true }),
      body: init.body,
    }));
    await verifyTurnstile("tok123", {
      secret: "shh",
      fetchFn: fetchFn as unknown as TurnstileFetch,
    });
    const call = fetchFn.mock.calls[0];
    expect(call?.[0]).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    expect(call?.[1].body.get("secret")).toBe("shh");
    expect(call?.[1].body.get("response")).toBe("tok123");
  });
});
