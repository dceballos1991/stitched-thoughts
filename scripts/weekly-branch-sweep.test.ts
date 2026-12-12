import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const DAY_MS = 86_400_000;

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

interface Harness {
  env: NodeJS.ProcessEnv;
  deleteLog: string;
}

function makeHarness(): Harness {
  const dir = mkdtempSync(path.join(tmpdir(), "st16-sweep-"));
  const branches = {
    branches: [
      { id: "br-template", name: "schema-template", created_at: isoDaysAgo(30) },
      { id: "br-pr1", name: "preview-pr-1", created_at: isoDaysAgo(10) },
      { id: "br-pr2", name: "preview-pr-2", created_at: isoDaysAgo(10) },
      { id: "br-pr3", name: "preview-pr-3", created_at: isoDaysAgo(1) },
      {
        id: "br-drill-live",
        name: "restore-drill-live",
        created_at: new Date(Date.now() - 3_600_000).toISOString(),
      },
      { id: "br-drill-old", name: "restore-drill-old", created_at: isoDaysAgo(3) },
    ],
  };
  const branchesPath = path.join(dir, "branches.json");
  writeFileSync(branchesPath, JSON.stringify(branches));
  const deleteLog = path.join(dir, "deletes.log");
  const curlPath = path.join(dir, "curl");
  writeFileSync(
    curlPath,
    [
      "#!/usr/bin/env bash",
      'for arg in "$@"; do',
      '  if [[ "$arg" == "DELETE" ]]; then echo "$@" >> "$MOCK_DELETE_LOG"; exit 0; fi',
      "done",
      'cat "$MOCK_BRANCHES_JSON"',
      "",
    ].join("\n"),
  );
  chmodSync(curlPath, 0o755);
  return {
    deleteLog,
    env: {
      ...process.env,
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}`,
      NEON_API_TOKEN: "test-token",
      NEON_PROJECT_ID: "proj-test",
      NEON_TEMPLATE_BRANCH_ID: "br-template",
      OPEN_PR_BRANCHES: "preview-pr-2",
      MOCK_BRANCHES_JSON: branchesPath,
      MOCK_DELETE_LOG: deleteLog,
    },
  };
}

function runSweep(env: NodeJS.ProcessEnv) {
  return spawnSync("bash", ["scripts/weekly-branch-sweep.sh"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env,
  });
}

describe("weekly-branch-sweep", () => {
  it("dry-run lists only stale branches and deletes nothing", () => {
    const harness = makeHarness();
    const result = runSweep(harness.env);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("WOULD DELETE name=preview-pr-1");
    expect(result.stdout).toContain("WOULD DELETE name=restore-drill-old");
    expect(result.stdout).toContain("KEEP name=preview-pr-2");
    expect(result.stdout).toContain("KEEP name=preview-pr-3");
    expect(result.stdout).toContain("KEEP name=restore-drill-live");
    expect(result.stdout).toContain("KEEP name=schema-template");
    expect(existsSync(harness.deleteLog)).toBe(false);
  });

  it("apply deletes only the stale branches, never restore-drill live ones", () => {
    const harness = makeHarness();
    const result = runSweep({ ...harness.env, SWEEP_APPLY: "1" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("DELETE name=preview-pr-1");
    expect(result.stdout).toContain("DELETE name=restore-drill-old");
    const deletes = readFileSync(harness.deleteLog, "utf8");
    expect(deletes).toContain("br-pr1");
    expect(deletes).toContain("br-drill-old");
    expect(deletes).not.toContain("br-pr2");
    expect(deletes).not.toContain("br-drill-live");
    expect(deletes).not.toContain("br-template");
  });
});
