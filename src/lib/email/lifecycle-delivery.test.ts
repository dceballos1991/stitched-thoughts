import type { Sql } from "postgres";
import { describe, expect, it } from "vitest";
import { seedEntryForDate } from "@/jobs/seed-words";
import type { LifecycleMailer, LifecycleSendInput } from "./mailer";
import {
  createLifecycleDelivery,
  pickWeeklyDoors,
  seedEntryForSpoolDay,
  type WeeklyDoorCandidate,
} from "./lifecycle-delivery";
import type { LifecycleDeliveryInput } from "./send-jobs";

// Real sends match the growth previews: the spool day's seed entry
// (word + gloss from the server seed table) rides every line letter,
// weekly letters add up to three text-free doors, daily none.

describe("seedEntryForSpoolDay", () => {
  const day = new Date(Date.UTC(2026, 5, 1));

  it("returns the day's English shelf entry for an English reader", () => {
    expect(seedEntryForSpoolDay("2026-06-01", ["en"])).toEqual(
      seedEntryForDate("en", day),
    );
  });

  it("resolves region tags by primary subtag", () => {
    expect(seedEntryForSpoolDay("2026-06-01", ["en-US"])).toEqual(
      seedEntryForDate("en", day),
    );
  });

  it("falls back to the English shelf for other readers at launch", () => {
    const expected = seedEntryForDate("en", day);
    expect(expected).not.toBeNull();
    expect(seedEntryForSpoolDay("2026-06-01", ["es"])).toEqual(expected);
    expect(seedEntryForSpoolDay("2026-06-01", [])).toEqual(expected);
  });

  it("returns null for an unparsable spool day", () => {
    expect(seedEntryForSpoolDay("not-a-day", ["en"])).toBeNull();
    expect(seedEntryForSpoolDay("", ["en"])).toBeNull();
  });
});

describe("pickWeeklyDoors", () => {
  const cand = (
    threadId: string,
    bucket: string,
    extra: Partial<WeeklyDoorCandidate> = {},
  ): WeeklyDoorCandidate => ({
    threadId,
    form: "story",
    hands: 2,
    bucket,
    ...extra,
  });

  it("picks one longest-waiting thread per stretch, in rotation order", () => {
    const doors = pickWeeklyDoors([
      cand("near-new", "nearly-knotted"),
      cand("fresh-old", "just-opened"),
      cand("fresh-new", "just-opened"),
      cand("mid-old", "moving"),
      cand("near-old", "nearly-knotted"),
    ]);
    // Input is longest-waiting first per stretch; the near pick is
    // the first nearly-knotted row in that order.
    expect(doors.map((d) => d.threadId)).toEqual([
      "fresh-old",
      "mid-old",
      "near-new",
    ]);
  });

  it("passes over an empty stretch and caps at three", () => {
    expect(
      pickWeeklyDoors([cand("only", "moving")]).map((d) => d.threadId),
    ).toEqual(["only"]);
    expect(pickWeeklyDoors([])).toEqual([]);
  });

  it("keeps only allowlisted forms and bare hand counts", () => {
    const doors = pickWeeklyDoors([
      cand("a", "just-opened", { form: "poem", hands: 1 }),
      cand("b", "moving", { form: "chain", hands: 9 }),
      cand("c", "nearly-knotted", { form: null, hands: null }),
    ]);
    expect(doors).toEqual([
      { threadId: "a", form: "poem", hands: 1 },
      { threadId: "b", form: null, hands: 9 },
      { threadId: "c", form: null, hands: null },
    ]);
  });

  it("ignores unknown buckets", () => {
    expect(pickWeeklyDoors([cand("x", "archived")])).toEqual([]);
  });
});

function captureMailer(sent: LifecycleSendInput[]): LifecycleMailer {
  return {
    sendLifecycle: async (input) => {
      sent.push(input);
      return { status: "sent", providerId: "provider-1" };
    },
  };
}

function fakeSql(rows: unknown[]): Sql {
  const tag = async () => rows;
  return tag as unknown as Sql;
}

function deliveryInput(
  spoolDay: string,
  patch: Partial<LifecycleDeliveryInput> = {},
): LifecycleDeliveryInput {
  return {
    queueId: "queue-1",
    userId: "writer-1",
    stream: "line",
    templateKey: "line-letter",
    dedupeKey: `lifecycle:line-letter:hmac:${spoolDay}`,
    spoolDay,
    scheduledFor: new Date(`${spoolDay}T05:00:00Z`),
    readLanguages: ["en"],
    to: "writer@example.test",
    emailHmac: "hmac",
    from: "letters@example.test",
    replyTo: "desk@example.test",
    postalAddress: "1 Example Street",
    ...patch,
  };
}

describe("createLifecycleDelivery line-letter wiring", () => {
  it("weekly (Monday) sends the seed word, its gloss, and described doors", async () => {
    const sent: LifecycleSendInput[] = [];
    const deliver = createLifecycleDelivery({
      sql: fakeSql([
        { thread_id: "door-a", form: "story", bucket: "just-opened", hands: 3 },
        { thread_id: "door-b", form: "poem", bucket: "moving", hands: 1 },
        { thread_id: "door-c", form: "chain", bucket: "nearly-knotted", hands: 5 },
      ]),
      mailer: captureMailer(sent),
      appBaseUrl: "https://stitchedthoughts.com",
    });
    const outcome = await deliver(deliveryInput("2026-06-01"));
    expect(outcome).toEqual({ outcome: "sent", providerId: "provider-1" });
    expect(sent).toHaveLength(1);
    const content = sent[0]!.content;
    expect(content.template).toBe("line-letter");
    if (content.template !== "line-letter") throw new Error("unreachable");
    const seed = seedEntryForDate("en", new Date(Date.UTC(2026, 5, 1)));
    expect(content.cadence).toBe("weekly");
    expect(content.seedWord).toBe(seed?.word);
    expect(content.seedGloss).toBe(seed?.gloss);
    expect(content.doors).toEqual([
      { threadId: "door-a", form: "story", hands: 3 },
      { threadId: "door-b", form: "poem", hands: 1 },
      { threadId: "door-c", form: null, hands: 5 },
    ]);
  });

  it("daily (Tuesday) sends the seed entry and no doors", async () => {
    const sent: LifecycleSendInput[] = [];
    const deliver = createLifecycleDelivery({
      sql: fakeSql([
        { thread_id: "door-a", form: "story", bucket: "just-opened", hands: 3 },
      ]),
      mailer: captureMailer(sent),
      appBaseUrl: "https://stitchedthoughts.com",
    });
    await deliver(deliveryInput("2026-06-02"));
    const content = sent[0]!.content;
    if (content.template !== "line-letter") throw new Error("unreachable");
    const seed = seedEntryForDate("en", new Date(Date.UTC(2026, 5, 2)));
    expect(content.cadence).toBe("daily");
    expect(content.seedWord).toBe(seed?.word);
    expect(content.seedGloss).toBe(seed?.gloss);
    expect(content.doors).toBeUndefined();
  });

  it("weekly with no open threads sends no doors key", async () => {
    const sent: LifecycleSendInput[] = [];
    const deliver = createLifecycleDelivery({
      sql: fakeSql([]),
      mailer: captureMailer(sent),
      appBaseUrl: "https://stitchedthoughts.com",
    });
    await deliver(deliveryInput("2026-06-01"));
    const content = sent[0]!.content;
    if (content.template !== "line-letter") throw new Error("unreachable");
    expect(content.doors).toBeUndefined();
  });
});
