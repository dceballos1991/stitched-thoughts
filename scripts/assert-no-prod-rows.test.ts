import type { Sql } from "postgres";
import { describe, expect, it } from "vitest";
import {
  PROD_ROW_TABLES,
  findProdRowViolations,
} from "./assert-no-prod-rows";

function fakeSql(counts: Record<string, number>): Sql {
  const sql = Object.assign(
    () => Promise.reject(new Error("tagged templates are unused here")),
    {
      unsafe: (query: string) => {
        const table = query.slice(query.indexOf(" FROM ") + 6).trim();
        return Promise.resolve([{ n: counts[table] ?? 0 }]);
      },
    },
  );
  return sql as unknown as Sql;
}

describe("findProdRowViolations", () => {
  it("pins the checked table set (writer, auth, restricted)", () => {
    expect([...PROD_ROW_TABLES]).toEqual([
      "writer_profiles",
      '"user"',
      '"session"',
      '"account"',
      '"verification"',
      "passkey",
      "restricted.author_links",
      "restricted.hand_links",
      "restricted.reveal_audit",
      "restricted.reveal_hmac_key",
    ]);
  });

  it("returns no violations on an empty template branch", async () => {
    await expect(findProdRowViolations(fakeSql({}))).resolves.toEqual([]);
  });

  it("reports seeded prod rows with their counts", async () => {
    const violations = await findProdRowViolations(
      fakeSql({ writer_profiles: 2, "restricted.author_links": 1 }),
    );
    expect(violations).toEqual([
      { table: "writer_profiles", count: 2 },
      { table: "restricted.author_links", count: 1 },
    ]);
  });
});
