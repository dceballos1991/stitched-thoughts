import { describe, expect, it } from "vitest";
import { assertFixtureTargetAllowed } from "./seed-fixtures";

const PREVIEW_URL = "postgres://role:pw@ep-preview-123.us-east-1.aws.neon.tech/db";
const PREVIEW_HOST = "ep-preview-123.us-east-1.aws.neon.tech";
const CONFIRMED = {
  seedFixtures: "1",
  confirmHost: PREVIEW_HOST,
};

describe("assertFixtureTargetAllowed", () => {
  it("allows an explicitly confirmed preview host", () => {
    expect(assertFixtureTargetAllowed(PREVIEW_URL, CONFIRMED)).toBe(
      PREVIEW_HOST,
    );
  });

  it("refuses without the SEED_FIXTURES=1 opt-in", () => {
    expect(() =>
      assertFixtureTargetAllowed(PREVIEW_URL, { confirmHost: PREVIEW_HOST }),
    ).toThrow(/SEED_FIXTURES=1/);
  });

  it("refuses on a confirm-host mismatch", () => {
    expect(() =>
      assertFixtureTargetAllowed(PREVIEW_URL, {
        seedFixtures: "1",
        confirmHost: "ep-other-999.us-east-1.aws.neon.tech",
      }),
    ).toThrow(/SEED_FIXTURES_CONFIRM_HOST/);
  });

  it("refuses the production host even when confirmed", () => {
    expect(() =>
      assertFixtureTargetAllowed(PREVIEW_URL, {
        ...CONFIRMED,
        productionHost: PREVIEW_HOST,
      }),
    ).toThrow(/production/);
  });

  it("refuses when the host matches PRODUCTION_DATABASE_URL", () => {
    expect(() =>
      assertFixtureTargetAllowed(PREVIEW_URL, {
        ...CONFIRMED,
        productionUrl: "postgres://role:pw@ep-preview-123.us-east-1.aws.neon.tech/prod",
      }),
    ).toThrow(/production/);
  });

  it("refuses a production-looking host as a backstop", () => {
    expect(() =>
      assertFixtureTargetAllowed(
        "postgres://role:pw@ep-prod-123.us-east-1.aws.neon.tech/db",
        {
          seedFixtures: "1",
          confirmHost: "ep-prod-123.us-east-1.aws.neon.tech",
        },
      ),
    ).toThrow(/production-looking/);
  });

  it("refuses a malformed database URL", () => {
    expect(() =>
      assertFixtureTargetAllowed("not a url", CONFIRMED),
    ).toThrow(/not a valid URL/);
  });
});
