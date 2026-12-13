// Profile-note write core (wave 8): caps refuse before any read,
// the tier-1 seam refuses rejects and quarantines, and with no
// moderator configured (the default) a note simply saves.
import { describe, expect, it, vi } from "vitest";
import type { WriteDeps, WriteModerationResult } from "./stitch";
import { setProfileNoteCore } from "./profile-note";

type TxCall = string;

function fakeDeps(moderate?: WriteDeps["moderate"]) {
  const calls: TxCall[] = [];
  const tx = async (strings: TemplateStringsArray): Promise<unknown[]> => {
    const sqlText = strings.join("?");
    calls.push(sqlText);
    if (sqlText.includes("update writer_profiles")) {
      return [{ pen_name: "marrow" }];
    }
    return [];
  };
  type FakeTx = typeof tx;
  const sql = {
    begin: async (run: (tx: FakeTx) => Promise<unknown>) => run(tx),
  };
  const invalidateWriter = vi.fn();
  const deps = {
    sql,
    writer: { userId: "user-1", sessionTokenHash: "hash-1" },
    moderate,
    invalidateWriter,
  } as unknown as WriteDeps;
  return { deps, calls, invalidateWriter };
}

function outcome(disposition: WriteModerationResult["disposition"]): WriteModerationResult {
  return {
    disposition,
    verdict: disposition === "pass" ? "pass" : "reject",
    reason: disposition === "pass" ? "sincere" : "spam",
    confidence: 0.99,
    model: "test-model",
    promptVersion: "test",
    usage: null,
  };
}

describe("setProfileNoteCore", () => {
  it("rejects an over-long note as too-long before moderating or writing", async () => {
    const moderate = vi.fn(async () => outcome("pass"));
    const { deps, calls } = fakeDeps(moderate);
    await expect(setProfileNoteCore("a".repeat(281), deps)).rejects.toMatchObject({
      code: "too-long",
    });
    await expect(
      setProfileNoteCore("one.\ntwo.\nthree.\nfour.\nfive.", deps),
    ).rejects.toMatchObject({ code: "too-long" });
    expect(moderate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("refuses a moderated reject and quarantine as not-a-stitch, storing nothing", async () => {
    for (const disposition of ["reject", "quarantine", "cached-reject"] as const) {
      const { deps, calls } = fakeDeps(async () => outcome(disposition));
      await expect(setProfileNoteCore("buy my book now.", deps)).rejects.toMatchObject({
        code: "not-a-stitch",
      });
      expect(calls.filter((call) => call.includes("update writer_profiles"))).toEqual([]);
    }
  });

  it("saves a passing note and clears with null without moderating", async () => {
    const seen: string[] = [];
    const moderate = vi.fn(async (input: { candidateText: string }) => {
      seen.push(input.candidateText);
      return outcome("pass");
    });
    const { deps, calls, invalidateWriter } = fakeDeps(moderate);

    await setProfileNoteCore("  quiet pieces, mostly.  ", deps);
    expect(seen).toEqual(["quiet pieces, mostly."]);
    expect(calls.filter((call) => call.includes("update writer_profiles"))).toHaveLength(1);
    expect(invalidateWriter).toHaveBeenCalledWith("marrow");

    await setProfileNoteCore(null, deps);
    expect(seen).toEqual(["quiet pieces, mostly."]);
    expect(calls.filter((call) => call.includes("update writer_profiles"))).toHaveLength(2);
  });

  it("saves with no moderator configured — moderation is off by default", async () => {
    const { deps } = fakeDeps(undefined);
    await expect(setProfileNoteCore("a note for readers.", deps)).resolves.toBeUndefined();
  });

  it("fails open when the moderator throws", async () => {
    const { deps } = fakeDeps(async () => {
      throw new Error("provider down");
    });
    await expect(setProfileNoteCore("a note for readers.", deps)).resolves.toBeUndefined();
  });
});
