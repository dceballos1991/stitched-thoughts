import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  audit,
  isPairedAuditData,
  observabilityCounters,
  type AuditExecutor,
} from "./audit";

// A fake executor records the drizzle-branch calls; the sql-template branch
// is exercised against local Postgres in the integration suite.
function fakeExecutor() {
  const executed: unknown[] = [];
  const executor: AuditExecutor = {
    execute: vi.fn(async (query: unknown) => {
      executed.push(query);
      return [];
    }),
  };
  return { executor, executed };
}

beforeEach(() => {
  observabilityCounters.auditDropped = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isPairedAuditData", () => {
  it("detects writer identity paired with a stitch id at any depth", () => {
    expect(
      isPairedAuditData({ writerId: "w1", stitchId: "s1" }),
    ).toBe(true);
    expect(isPairedAuditData({ userId: "u1", stitchId: "s1" })).toBe(true);
    expect(isPairedAuditData({ penName: "violet", stitchId: "s1" })).toBe(
      true,
    );
    expect(
      isPairedAuditData({ email: "a@example.invalid", stitchId: "s1" }),
    ).toBe(true);
    expect(
      isPairedAuditData({ nested: [{ stitchId: "s1" }], writerId: "w1" }),
    ).toBe(true);
  });

  it("allows either half on its own and ignores empty identity values", () => {
    expect(isPairedAuditData({ writerId: "w1" })).toBe(false);
    expect(isPairedAuditData({ stitchId: "s1" })).toBe(false);
    expect(isPairedAuditData({})).toBe(false);
    expect(
      isPairedAuditData({ writerId: null, stitchId: "s1" }),
    ).toBe(false);
    expect(isPairedAuditData({ reason: "hide", seq: 3 })).toBe(false);
  });
});

describe("audit pairing guard", () => {
  it("refuses a paired entry in dev/test and writes nothing", async () => {
    const { executor, executed } = fakeExecutor();
    await expect(
      audit(
        executor,
        {
          action: "hide_stitch",
          data: { writerId: "w1", stitchId: "s1" },
        },
        { production: false },
      ),
    ).rejects.toThrow(/pairs a writer identity/);
    expect(executed).toHaveLength(0);
    expect(observabilityCounters.auditDropped).toBe(0);
  });

  it("allows an unpaired entry through to the executor", async () => {
    const { executor, executed } = fakeExecutor();
    await audit(
      executor,
      { action: "set_timezone", actorUserId: "u1" },
      { production: false },
    );
    expect(executed).toHaveLength(1);
    await audit(
      executor,
      {
        action: "hide_stitch",
        actorUserId: "steward-1",
        entityType: "stitch",
        entityId: "s1",
        data: { reasonCode: "spam" },
      },
      { production: false },
    );
    expect(executed).toHaveLength(2);
  });

  it("drops a paired entry silently in production and counts it", async () => {
    const { executor, executed } = fakeExecutor();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await audit(
        executor,
        {
          action: "hide_stitch",
          data: { penName: "violet", stitchId: "s1" },
        },
        { production: true },
      );
      expect(executed).toHaveLength(0);
      expect(observabilityCounters.auditDropped).toBe(1);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("reads production mode from NODE_ENV when no option is given", async () => {
    const { executor, executed } = fakeExecutor();
    vi.stubEnv("NODE_ENV", "production");
    await audit(executor, {
      action: "hide_stitch",
      data: { email: "a@example.invalid", stitchId: "s1" },
    });
    expect(executed).toHaveLength(0);
    expect(observabilityCounters.auditDropped).toBe(1);

    vi.stubEnv("NODE_ENV", "test");
    await expect(
      audit(executor, {
        action: "hide_stitch",
        data: { email: "a@example.invalid", stitchId: "s1" },
      }),
    ).rejects.toThrow(/pairs a writer identity/);
  });
});
