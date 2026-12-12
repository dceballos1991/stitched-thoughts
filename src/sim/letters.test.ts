import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences, Notification } from "@/domain/types";
import {
  isSimPaused,
  normalizeSimEmailPreferences,
  shiftSpoolDay,
  simLettersFor,
  simPauseUntilDate,
  type SimLetterSource,
} from "./letters";

const TODAY = "2026-06-10"; // a Wednesday

function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
  return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
}

function notice(patch: Partial<Notification> = {}): Notification {
  return {
    id: "notif-1",
    kind: "stitched",
    threadId: "thread-1",
    penName: "secret actor name",
    stitchLead: "SECRETSTITCHLEAD",
    createdAt: "2026-06-10T09:00:00.000Z",
    read: false,
    ...patch,
  };
}

function source(patch: Partial<SimLetterSource> = {}): SimLetterSource {
  return {
    prefs: prefs(),
    notifications: [],
    dailyLineText: "the ferry was late again",
    keptDates: [],
    todaySpoolDay: TODAY,
    ...patch,
  };
}

describe("normalizeSimEmailPreferences", () => {
  it("reads unknown shapes as the all-off defaults", () => {
    expect(normalizeSimEmailPreferences(null)).toEqual(DEFAULT_EMAIL_PREFERENCES);
    expect(normalizeSimEmailPreferences("weekly")).toEqual(DEFAULT_EMAIL_PREFERENCES);
    expect(normalizeSimEmailPreferences({ lineCadence: "monthly", digest: "yes" })).toEqual(
      DEFAULT_EMAIL_PREFERENCES,
    );
  });

  it("clears the window while the cadence is off", () => {
    expect(
      normalizeSimEmailPreferences({ lineCadence: "off", lineWindow: "morning" }).lineWindow,
    ).toBeNull();
    expect(
      normalizeSimEmailPreferences({ lineCadence: "weekly", lineWindow: "evening" }).lineWindow,
    ).toBe("evening");
  });

  it("keeps only real spool days as the pause date", () => {
    expect(normalizeSimEmailPreferences({ pausedUntil: "2026-02-30" }).pausedUntil).toBeNull();
    expect(normalizeSimEmailPreferences({ pausedUntil: "soon" }).pausedUntil).toBeNull();
    expect(normalizeSimEmailPreferences({ pausedUntil: "2026-07-10" }).pausedUntil).toBe(
      "2026-07-10",
    );
  });
});

describe("pause helpers", () => {
  it("pauses from the pause day until it passes", () => {
    expect(isSimPaused(prefs({ pausedUntil: TODAY }), TODAY)).toBe(true);
    expect(isSimPaused(prefs({ pausedUntil: "2026-06-09" }), TODAY)).toBe(false);
    expect(isSimPaused(prefs(), TODAY)).toBe(false);
  });

  it("pauses for thirty spool days", () => {
    expect(simPauseUntilDate(new Date(2026, 5, 10, 12, 0, 0).toISOString())).toBe("2026-07-10");
    expect(shiftSpoolDay("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("simLettersFor", () => {
  it("queues nothing while every stream is off", () => {
    expect(
      simLettersFor(
        source({
          notifications: [notice(), notice({ id: "n2", kind: "invited" })],
        }),
      ),
    ).toEqual([]);
  });

  it("queues a daily line letter and skips a kept day", () => {
    const daily = prefs({ lineCadence: "daily", lineWindow: "morning" });
    const letters = simLettersFor(source({ prefs: daily }));
    expect(letters).toHaveLength(1);
    expect(letters[0]?.templateKey).toBe("line-letter");
    expect(letters[0]?.subject).toBe("today's line.");
    expect(letters[0]?.bodyLine).toBe("the ferry was late again");
    expect(letters[0]?.scheduledLabel).toBe("today, morning");
    expect(simLettersFor(source({ prefs: daily, keptDates: [TODAY] }))).toEqual([]);
  });

  it("queues the weekly line letter for mondays", () => {
    const weekly = prefs({ lineCadence: "weekly", lineWindow: "evening" });
    const wednesday = simLettersFor(source({ prefs: weekly }));
    expect(wednesday[0]?.spoolDay).toBe("2026-06-15");
    expect(wednesday[0]?.scheduledLabel).toBe("mondays, evening");
    const monday = simLettersFor(source({ prefs: weekly, todaySpoolDay: "2026-06-08" }));
    expect(monday[0]?.spoolDay).toBe("2026-06-08");
    expect(monday[0]?.scheduledLabel).toBe("today, evening");
  });

  it("coalesces the digest text-free and rolls it behind the line slot", () => {
    const both = prefs({
      lineCadence: "daily",
      lineWindow: "morning",
      digest: true,
    });
    const letters = simLettersFor(
      source({
        prefs: both,
        notifications: [
          notice(),
          notice({ id: "n2", threadId: "thread-2", kind: "knotted" }),
          notice({ id: "n3", kind: "moderation", penName: null, stitchLead: null }),
          notice({ id: "n4", kind: "invited" }),
          notice({ id: "n5", read: true }),
        ],
      }),
    );
    expect(letters.map((letter) => letter.templateKey)).toEqual([
      "line-letter",
      "thread-digest",
    ]);
    const digest = letters[1];
    expect(digest?.bodyLine).toBe("a thread you are in was knotted.");
    expect(digest?.spoolDay).toBe("2026-06-11");
    expect(digest?.scheduledLabel).toBe("next slot");
    const rendered = JSON.stringify(letters);
    expect(rendered).not.toContain("SECRETSTITCHLEAD");
    expect(rendered).not.toContain("secret actor name");
    expect(rendered).not.toContain("thread-1");
  });

  it("ignores moderation and read rows for the digest", () => {
    const digestOnly = prefs({ digest: true });
    expect(
      simLettersFor(
        source({
          prefs: digestOnly,
          notifications: [notice({ kind: "moderation" }), notice({ read: true })],
        }),
      ),
    ).toEqual([]);
  });

  it("queues one text-free invite prompt for an unseen invitation", () => {
    const letters = simLettersFor(
      source({ prefs: prefs({ invites: true }), notifications: [notice({ kind: "invited" })] }),
    );
    expect(letters).toHaveLength(1);
    expect(letters[0]?.templateKey).toBe("invite-prompt");
    expect(letters[0]?.bodyLine).toBe("someone invited you to add a stitch.");
    expect(JSON.stringify(letters)).not.toContain("secret actor name");
  });

  it("queues the bound-month note at month end after a kept day", () => {
    const letters = simLettersFor(
      source({ prefs: prefs({ boundMonth: true }), keptDates: ["2026-06-03"] }),
    );
    expect(letters[0]?.templateKey).toBe("bound-month");
    expect(letters[0]?.spoolDay).toBe("2026-06-30");
    expect(letters[0]?.scheduledLabel).toBe("month end");
    expect(
      simLettersFor(source({ prefs: prefs({ boundMonth: true }), keptDates: ["2026-05-03"] })),
    ).toEqual([]);
  });

  it("queues nothing while paused, and no product note without a change", () => {
    const pausedPrefs = prefs({
      lineCadence: "daily",
      lineWindow: "morning",
      digest: true,
      productNotes: true,
      pausedUntil: "2026-07-10",
    });
    expect(
      simLettersFor(source({ prefs: pausedPrefs, notifications: [notice()] })),
    ).toEqual([]);
    expect(simLettersFor(source({ prefs: prefs({ productNotes: true }) }))).toEqual([]);
  });

  it("falls back to a generic line body when no line resolves", () => {
    const letters = simLettersFor(
      source({
        prefs: prefs({ lineCadence: "daily" }),
        dailyLineText: null,
      }),
    );
    expect(letters[0]?.bodyLine).toBe("today's line is ready in the app.");
  });
});
