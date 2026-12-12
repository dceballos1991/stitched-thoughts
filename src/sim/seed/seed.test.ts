import { describe, expect, it } from "vitest";
import { countWords, detectLanguage, validateTags } from "@/domain/rules";
import { WRITERS } from "./writers";
import { SEED_THREADS } from "./threads";
import { SEED_WORDS } from "./seeds";
import { SEED_GLOSSES } from "./glosses";
import { INCOMING, OPENINGS } from "./incoming";
import { DAILY_LINE_TABLES, dailyLineForDate, resolveDailyLine } from "./daily-lines";

const FORMS = ["story", "poem", "lyric", "fragment"] as const;
type Form = (typeof FORMS)[number];

const BANNED = ["tapestry", "whispers of", "symphony", "testament", "in a world where"];

function countByForm(forms: Form[]): Map<Form, number> {
  const counts = new Map<Form, number>(FORMS.map((form) => [form, 0]));
  for (const form of forms) counts.set(form, (counts.get(form) ?? 0) + 1);
  return counts;
}

function label(index: number, form: Form, title: string | null): string {
  return `thread ${index} (${form}${title ? ` "${title}"` : ""})`;
}

const allStitches = SEED_THREADS.flatMap((thread) => thread.stitches);

const allProse: string[] = [
  ...WRITERS.map((writer) => writer.voice),
  ...SEED_WORDS,
  ...Object.values(SEED_GLOSSES),
  ...SEED_THREADS.flatMap((thread) => [
    ...(thread.title ? [thread.title] : []),
    ...thread.tags,
    ...thread.stitches.map((stitch) => stitch.text),
  ]),
  ...INCOMING.map((stitch) => stitch.text),
  ...OPENINGS.flatMap((opening) => [
    ...(opening.title ? [opening.title] : []),
    ...(opening.tags ?? []),
    opening.text,
  ]),
];

describe("writers", () => {
  it("has 16 writers with unique pen names of 3-20 characters", () => {
    expect(WRITERS).toHaveLength(16);
    const penNames = WRITERS.map((writer) => writer.penName);
    expect(new Set(penNames).size, "pen names must be unique").toBe(WRITERS.length);
    for (const writer of WRITERS) {
      expect(writer.penName.length, `"${writer.penName}" length`).toBeGreaterThanOrEqual(3);
      expect(writer.penName.length, `"${writer.penName}" length`).toBeLessThanOrEqual(20);
      expect(writer.voice.trim().length, `${writer.penName} voice`).toBeGreaterThan(0);
      expect(writer.voice.includes("\n"), `${writer.penName} voice is one line`).toBe(false);
    }
  });

  it("uses every writer at least once in the seed threads", () => {
    const used = new Set(allStitches.map((stitch) => stitch.by));
    for (const writer of WRITERS) {
      expect(used.has(writer.penName), `${writer.penName} never stitches`).toBe(true);
    }
  });
});

describe("seed words", () => {
  it("has 60 unique single plain words", () => {
    expect(SEED_WORDS).toHaveLength(60);
    expect(new Set(SEED_WORDS).size, "seed words must be unique").toBe(SEED_WORDS.length);
    for (const word of SEED_WORDS) {
      expect(countWords(word), `"${word}" is one word`).toBe(1);
      expect(word, `"${word}" is a plain lowercase word`).toMatch(/^[a-z]+$/);
    }
  });

  it("has a one-line lowercase gloss for every seed word, and no extras", () => {
    expect([...Object.keys(SEED_GLOSSES)].sort()).toEqual([...SEED_WORDS].sort());
    for (const [word, gloss] of Object.entries(SEED_GLOSSES)) {
      expect(gloss.trim().length, `${word} gloss is present`).toBeGreaterThan(0);
      expect(gloss, `${word} gloss is one line`).not.toContain("\n");
      expect(gloss, `${word} gloss carries no terminal stop`).not.toMatch(/\.$/);
      expect(gloss, `${word} gloss is lowercase`).toBe(gloss.toLowerCase());
    }
  });
});

describe("seed threads", () => {
  it("has 37 threads: 12 knotted and 25 open, with balanced forms", () => {
    expect(SEED_THREADS).toHaveLength(37);
    expect(SEED_THREADS.filter((thread) => thread.knotted)).toHaveLength(12);
    expect(SEED_THREADS.filter((thread) => !thread.knotted)).toHaveLength(25);
    const counts = countByForm(SEED_THREADS.map((thread) => thread.form));
    for (const form of FORMS) {
      const count = counts.get(form) ?? 0;
      expect(count, `${form} thread count`).toBeGreaterThanOrEqual(5);
      // Story carries the two strand seeds on top of its pre-strand ten.
      expect(count, `${form} thread count`).toBeLessThanOrEqual(12);
    }
  });

  it("gives every seed thread a unique stable seedKey", () => {
    const keys = SEED_THREADS.map((thread) => thread.seedKey);
    for (const key of keys) {
      expect(key, "seedKey shape").toMatch(/^[a-z0-9-]+$/);
    }
    expect(new Set(keys).size, "seedKeys must be unique").toBe(keys.length);
  });

  // Strands (ST0): seed stitch paths via parentIndex (absent = the
  // previous stitch, the linear chain every older seed means).
  function seedPaths(thread: (typeof SEED_THREADS)[number]): number[][] {
    const parentOf = (stitchIndex: number): number =>
      stitchIndex === 0 ? -1 : (thread.stitches[stitchIndex]?.parentIndex ?? stitchIndex - 1);
    const parents = new Set(thread.stitches.map((_, stitchIndex) => parentOf(stitchIndex)));
    const paths: number[][] = [];
    thread.stitches.forEach((_, endIndex) => {
      if (parents.has(endIndex)) return;
      const path: number[] = [];
      let cursor = endIndex;
      while (cursor >= 0) {
        path.unshift(cursor);
        cursor = parentOf(cursor);
      }
      paths.push(path);
    });
    return paths;
  }

  it("gives knotted threads 5-8 stitches and open strands 1-7 (the per-strand 8 cap)", () => {
    SEED_THREADS.forEach((thread, index) => {
      const name = label(index, thread.form, thread.title);
      const knottedEnds = new Set(thread.knottedStrandIndexes ?? []);
      if (thread.knotted) {
        expect(thread.stitches.length, `${name} knotted length`).toBeGreaterThanOrEqual(5);
        expect(thread.stitches.length, `${name} knotted length`).toBeLessThanOrEqual(8);
      }
      for (const path of seedPaths(thread)) {
        const endIndex = path[path.length - 1] ?? -1;
        expect(path.length, `${name} strand path never exceeds 8 stitches`).toBeLessThanOrEqual(8);
        if (!thread.knotted && !knottedEnds.has(endIndex)) {
          expect(path.length, `${name} open strand length`).toBeGreaterThanOrEqual(1);
          expect(path.length, `${name} open strand length`).toBeLessThanOrEqual(7);
        }
      }
    });
  });

  it("seeds every open bucket, plus a resting mid-thread thread for ageing promotion (idea 5)", () => {
    const open = SEED_THREADS.filter((thread) => !thread.knotted);
    // Just opened, moving and nearly knotted all reach the Open feed.
    expect(open.some((thread) => thread.stitches.length <= 2), "a just-opened seed").toBe(true);
    expect(open.some((thread) => thread.stitches.length >= 3 && thread.stitches.length <= 4), "a moving seed").toBe(true);
    expect(open.some((thread) => thread.stitches.length >= 5), "a nearly-knotted seed").toBe(true);
    // At least one seed has rested 3+ days past its last stitch with 3+
    // stitches, so the ageing promotion has something to lift on day one.
    const resting = open.filter((thread) => {
      const gaps = thread.stitches.reduce((sum, stitch) => sum + stitch.minutesAfterPrevious, 0);
      const idleMinutes = thread.openedHoursAgo * 60 - gaps;
      return thread.stitches.length >= 3 && idleMinutes >= 3 * 24 * 60;
    });
    expect(resting.length, "resting mid-thread seeds").toBeGreaterThanOrEqual(1);
  });

  it("knots some threads early, by the opener, at 3-6 stitches", () => {
    const early = SEED_THREADS.filter(
      (thread) =>
        thread.knotted &&
        thread.stitches.length >= 3 &&
        thread.stitches.length <= 6 &&
        thread.stitches[thread.stitches.length - 1]?.by === thread.stitches[0]?.by,
    );
    expect(early.length, "opener-knotted threads of 3-6 stitches").toBeGreaterThanOrEqual(2);
  });

  it("keeps every stitch within 1-50 words, most within 15-45", () => {
    for (const thread of SEED_THREADS) {
      for (const stitch of thread.stitches) {
        const words = countWords(stitch.text);
        expect(words, `stitch by ${stitch.by}: "${stitch.text}"`).toBeGreaterThanOrEqual(1);
        expect(words, `stitch by ${stitch.by}: "${stitch.text}"`).toBeLessThanOrEqual(50);
        expect(stitch.text, "stitch text has no stray outer whitespace").toBe(stitch.text.trim());
      }
    }
    const inRange = allStitches.filter((stitch) => {
      const words = countWords(stitch.text);
      return words >= 15 && words <= 45;
    }).length;
    expect(inRange / allStitches.length, "share of stitches in 15-45 words").toBeGreaterThan(0.5);
  });

  it("keeps every strand path within 500 words", () => {
    SEED_THREADS.forEach((thread, index) => {
      for (const path of seedPaths(thread)) {
        const total = path.reduce(
          (sum, stitchIndex) => sum + countWords(thread.stitches[stitchIndex]?.text ?? ""),
          0,
        );
        expect(total, `${label(index, thread.form, thread.title)} strand words`).toBeLessThanOrEqual(500);
      }
    });
  });

  it("never gives a hand two stitches in a row along a path, nor more than 2 per thread", () => {
    SEED_THREADS.forEach((thread, index) => {
      const name = label(index, thread.form, thread.title);
      thread.stitches.forEach((stitch, stitchIndex) => {
        if (stitchIndex === 0) return;
        const parentIndex = stitch.parentIndex ?? stitchIndex - 1;
        const parent = thread.stitches[parentIndex];
        if (parent) {
          expect(stitch.by, `${name} stitch ${stitchIndex} repeats its parent hand`).not.toBe(parent.by);
        }
      });
      const perHand = new Map<string, number>();
      for (const stitch of thread.stitches) {
        perHand.set(stitch.by, (perHand.get(stitch.by) ?? 0) + 1);
      }
      for (const [penName, count] of perHand) {
        expect(count, `${name}: ${penName} stitches`).toBeLessThanOrEqual(2);
      }
    });
  });

  it("locks each hand's named or anonymous choice per thread", () => {
    SEED_THREADS.forEach((thread, index) => {
      const signatureByHand = new Map<string, boolean>();
      for (const stitch of thread.stitches) {
        const seen = signatureByHand.get(stitch.by);
        if (seen !== undefined) {
          expect(stitch.anonymous, `${label(index, thread.form, thread.title)}: ${stitch.by} changed signature`).toBe(seen);
        } else {
          signatureByHand.set(stitch.by, stitch.anonymous);
        }
      }
    });
  });

  it("only uses pen names from WRITERS", () => {
    const penNames = new Set(WRITERS.map((writer) => writer.penName));
    for (const stitch of allStitches) {
      expect(penNames.has(stitch.by), `"${stitch.by}" is not a seeded writer`).toBe(true);
    }
  });

  it("makes about 40% of stitches anonymous", () => {
    const share = allStitches.filter((stitch) => stitch.anonymous).length / allStitches.length;
    expect(share, "anonymous share").toBeGreaterThanOrEqual(0.35);
    expect(share, "anonymous share").toBeLessThanOrEqual(0.45);
  });

  it("titles about half the threads, each title at most 6 words", () => {
    const titled = SEED_THREADS.filter((thread) => thread.title !== null);
    expect(titled.length, "threads with titles").toBeGreaterThanOrEqual(16);
    // 19 pre-strand titles plus the two strand seeds (ST0).
    expect(titled.length, "threads with titles").toBeLessThanOrEqual(21);
    for (const thread of titled) {
      const words = countWords(thread.title ?? "");
      expect(words, `"${thread.title}" title words`).toBeGreaterThanOrEqual(1);
      expect(words, `"${thread.title}" title words`).toBeLessThanOrEqual(6);
    }
  });

  it("spreads openedHoursAgo from about 0.2 to 240 hours", () => {
    for (const thread of SEED_THREADS) {
      expect(thread.openedHoursAgo, "openedHoursAgo range").toBeGreaterThanOrEqual(0.2);
      // 240 is the maximal strand seed's runway (ST0): its stitches
      // span about six days, then it rests 3+ days for ageing promotion.
      expect(thread.openedHoursAgo, "openedHoursAgo range").toBeLessThanOrEqual(240);
    }
    expect(Math.min(...SEED_THREADS.map((thread) => thread.openedHoursAgo))).toBeLessThanOrEqual(1);
    expect(Math.max(...SEED_THREADS.map((thread) => thread.openedHoursAgo))).toBeGreaterThanOrEqual(100);
  });

  it("times stitches after the previous one, inside the thread's age", () => {
    SEED_THREADS.forEach((thread, index) => {
      const name = label(index, thread.form, thread.title);
      expect(thread.stitches[0]?.minutesAfterPrevious, `${name} opening gap`).toBe(0);
      for (const stitch of thread.stitches.slice(1)) {
        expect(stitch.minutesAfterPrevious, `${name} later gap`).toBeGreaterThan(0);
      }
      const total = thread.stitches.reduce((sum, stitch) => sum + stitch.minutesAfterPrevious, 0);
      expect(total, `${name} gaps fit inside openedHoursAgo`).toBeLessThanOrEqual(thread.openedHoursAgo * 60);
    });
  });

  it("uses line breaks in every poem and lyric stitch, and none in story or fragment", () => {
    for (const thread of SEED_THREADS) {
      for (const stitch of thread.stitches) {
        const hasBreak = stitch.text.includes("\n");
        if (thread.form === "poem" || thread.form === "lyric") {
          expect(hasBreak, `${thread.form} stitch by ${stitch.by} needs a line break`).toBe(true);
        } else {
          expect(hasBreak, `${thread.form} stitch by ${stitch.by} must be one block`).toBe(false);
        }
      }
    }
  });
});

describe("incoming stitches", () => {
  it("has 52 stitches (40 English, 12 in other languages), each 12-45 words", () => {
    expect(INCOMING).toHaveLength(52);
    const counts = countByForm(INCOMING.map((stitch) => stitch.form));
    for (const form of FORMS) {
      expect(counts.get(form), `${form} incoming count`).toBeGreaterThanOrEqual(10);
    }
    const otherLanguages = new Set(
      INCOMING.flatMap((stitch) => (stitch.lang !== undefined ? [stitch.lang] : [])),
    );
    expect(otherLanguages).toEqual(new Set(["es", "fr", "pt", "de", "ja", "ko"]));
    expect(INCOMING.filter((stitch) => stitch.lang === undefined)).toHaveLength(40);
    for (const stitch of INCOMING) {
      const words = countWords(stitch.text);
      expect(words, `${stitch.form} incoming: "${stitch.text}"`).toBeGreaterThanOrEqual(12);
      expect(words, `${stitch.form} incoming: "${stitch.text}"`).toBeLessThanOrEqual(45);
      const hasBreak = stitch.text.includes("\n");
      if (stitch.form === "poem" || stitch.form === "lyric") {
        expect(hasBreak, `${stitch.form} incoming needs a line break`).toBe(true);
      } else {
        expect(hasBreak, `${stitch.form} incoming must be one block`).toBe(false);
      }
    }
  });
});

describe("openings", () => {
  it("has 18 openings (12 English, 6 in other languages), each a single stitch of 1-50 words", () => {
    expect(OPENINGS).toHaveLength(18);
    const counts = countByForm(OPENINGS.map((opening) => opening.form));
    for (const form of FORMS) {
      expect(counts.get(form), `${form} opening count`).toBeGreaterThanOrEqual(3);
    }
    const otherLanguages = new Set(
      OPENINGS.flatMap((opening) => (opening.lang !== undefined ? [opening.lang] : [])),
    );
    expect(otherLanguages).toEqual(new Set(["es", "fr", "pt", "ja", "de", "ko"]));
    expect(OPENINGS.filter((opening) => opening.lang === undefined)).toHaveLength(12);
    for (const opening of OPENINGS) {
      if (opening.lang !== undefined) {
        expect(detectLanguage(opening.text), `opening in ${opening.lang}`).toBe(opening.lang);
      }
      if (opening.tags !== undefined) {
        expect(validateTags(opening.tags), `opening tags ${opening.tags.join(", ")}`).toEqual({ ok: true });
      }
    }
    for (const opening of OPENINGS) {
      const words = countWords(opening.text);
      expect(words, `${opening.form} opening words`).toBeGreaterThanOrEqual(1);
      expect(words, `${opening.form} opening words`).toBeLessThanOrEqual(50);
      const hasBreak = opening.text.includes("\n");
      if (opening.form === "poem" || opening.form === "lyric") {
        expect(hasBreak, `${opening.form} opening needs a line break`).toBe(true);
      } else {
        expect(hasBreak, `${opening.form} opening must be one block`).toBe(false);
      }
    }
  });

  it("titles about half the openings, each title at most 6 words", () => {
    const titled = OPENINGS.filter((opening) => opening.title !== null);
    expect(titled.length, "openings with titles").toBeGreaterThanOrEqual(8);
    expect(titled.length, "openings with titles").toBeLessThanOrEqual(11);
    for (const opening of titled) {
      const words = countWords(opening.title ?? "");
      expect(words, `"${opening.title}" title words`).toBeGreaterThanOrEqual(1);
      expect(words, `"${opening.title}" title words`).toBeLessThanOrEqual(6);
    }
  });
});

describe("tags and languages (round 3)", () => {
  it("gives every seed thread 0-3 valid tags", () => {
    for (const thread of SEED_THREADS) {
      expect(validateTags(thread.tags), `tags of "${thread.title ?? thread.stitches[0]?.text}"`).toEqual({ ok: true });
    }
  });

  it("seeds at least 8 non-English threads across es, fr, pt, ja, de, ko, openings detected as their language", () => {
    const nonEnglish = SEED_THREADS.filter((thread) => thread.lang !== undefined && thread.lang !== "en");
    expect(nonEnglish.length).toBeGreaterThanOrEqual(8);
    expect(new Set(nonEnglish.map((thread) => thread.lang))).toEqual(
      new Set(["es", "fr", "pt", "ja", "de", "ko"]),
    );
    for (const thread of nonEnglish) {
      const opening = thread.stitches[0];
      expect(opening, "non-English thread has an opening").toBeDefined();
      expect(detectLanguage(opening?.text ?? ""), `opening of ${thread.lang} thread`).toBe(thread.lang);
      expect(thread.tags.length, `${thread.lang} thread carries tags in its language`).toBeGreaterThanOrEqual(1);
      for (const tag of thread.tags) {
        expect(tag, `${thread.lang} tag "${tag}" is lowercase`).toBe(tag.toLowerCase());
      }
    }
    const english = SEED_THREADS.filter((thread) => thread.lang === undefined);
    for (const thread of english) {
      expect(detectLanguage(thread.stitches[0]?.text ?? ""), `opening of "${thread.title ?? "untitled"}"`).toBe("en");
    }
  });
});

describe("banned words and tone", () => {
  it("keeps banned phrases out of every piece of seed content", () => {
    for (const text of allProse) {
      const lower = text.toLowerCase();
      for (const banned of BANNED) {
        expect(lower.includes(banned), `"${banned}" appears in: "${text}"`).toBe(false);
      }
    }
  });

  it("uses no exclamation marks anywhere in the seed content", () => {
    for (const text of allProse) {
      expect(text.includes("!"), `exclamation mark in: "${text}"`).toBe(false);
    }
  });
});

describe("daily lines (daily line round, WP0, ruling T4)", () => {
  const EN_ENDINGS = new Set([
    "a", "across", "after", "against", "and", "as", "at", "because", "before", "between",
    "by", "for", "from", "in", "into", "near", "of", "on", "over", "since",
    "the", "through", "to", "toward", "under", "until", "we", "when", "whenever",
    "while", "with", "without",
  ]);
  const ES_ENDINGS = new Set([
    "a", "al", "bajo", "con", "contra", "cuando", "de", "desde", "el", "en", "entre",
    "hasta", "hacia", "junto", "la", "las", "los", "mientras", "para", "pero",
    "porque", "sin", "sobre", "un", "una", "y",
  ]);
  const JA_ENDINGS = ["ながら", "のに", "けど", "たら", "ても", "て", "が", "は", "を", "に", "へ", "で", "と", "し", "も", "か"];

  function shiftedDays(dateStr: string, days: number): string {
    const date = new Date(`${dateStr}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  it("carries 42 English lines and 28 Spanish and 28 Japanese, in those shards only", () => {
    expect(Object.keys(DAILY_LINE_TABLES).sort()).toEqual(["en", "es", "ja"]);
    expect(DAILY_LINE_TABLES.en).toHaveLength(42);
    expect(DAILY_LINE_TABLES.es).toHaveLength(28);
    expect(DAILY_LINE_TABLES.ja).toHaveLength(28);
  });

  it("keeps every line unique within its shard, and in the no-banned-words tone", () => {
    for (const [shard, lines] of Object.entries(DAILY_LINE_TABLES)) {
      expect(new Set(lines).size, `${shard} lines are unique`).toBe(lines.length);
      for (const line of lines) {
        for (const banned of BANNED) {
          expect(line.toLowerCase().includes(banned), `"${banned}" in: "${line}"`).toBe(false);
        }
        expect(line.includes("!"), `no exclamation in: "${line}"`).toBe(false);
      }
    }
  });

  it("keeps every line at most twelve words, concrete and unfinished", () => {
    for (const line of DAILY_LINE_TABLES.en ?? []) {
      const tokens = line.split(/\s+/u).filter(Boolean);
      expect(tokens.length, `"${line}" word count`).toBeLessThanOrEqual(12);
      expect(tokens.length, `"${line}" is more than a fragment`).toBeGreaterThanOrEqual(3);
      expect(EN_ENDINGS.has(tokens[tokens.length - 1] ?? ""), `"${line}" ends mid-sentence`).toBe(true);
    }
    for (const line of DAILY_LINE_TABLES.es ?? []) {
      const tokens = line.split(/\s+/u).filter(Boolean);
      expect(tokens.length, `"${line}" word count`).toBeLessThanOrEqual(12);
      expect(tokens.length, `"${line}" is more than a fragment`).toBeGreaterThanOrEqual(3);
      expect(ES_ENDINGS.has(tokens[tokens.length - 1] ?? ""), `"${line}" ends mid-sentence`).toBe(true);
    }
    for (const line of DAILY_LINE_TABLES.ja ?? []) {
      expect(countWords(line), `"${line}" word count`).toBeLessThanOrEqual(12);
      expect(countWords(line), `"${line}" is more than a fragment`).toBeGreaterThanOrEqual(3);
      expect(JA_ENDINGS.some((ending) => line.endsWith(ending)), `"${line}" ends mid-sentence`).toBe(true);
      expect(detectLanguage(line), `"${line}" reads as Japanese`).toBe("ja");
    }
    for (const lines of Object.values(DAILY_LINE_TABLES)) {
      for (const line of lines) {
        expect(line, `"${line}" carries no terminal stop`).not.toMatch(/[.!?…。]$/u);
      }
    }
  });

  it("resolves every line by id and nothing else", () => {
    for (const [shard, lines] of Object.entries(DAILY_LINE_TABLES)) {
      lines.forEach((line, index) => {
        const id = `${shard}-${String(index).padStart(3, "0")}`;
        expect(resolveDailyLine(id)).toEqual({ id, text: line, lang: shard });
      });
    }
    expect(resolveDailyLine("fr-000")).toBeNull();
    expect(resolveDailyLine("en-999")).toBeNull();
    expect(resolveDailyLine("en-42")).toBeNull();
    expect(resolveDailyLine("bogus")).toBeNull();
    expect(resolveDailyLine(null)).toBeNull();
    expect(resolveDailyLine(undefined)).toBeNull();
  });

  it("serves one stable line per shard per day, English for every other shard", () => {
    const today = dailyLineForDate("2026-06-10", "en");
    expect(today).not.toBeNull();
    expect(today?.date).toBe("2026-06-10");
    expect(today?.lang).toBe("en");
    expect(resolveDailyLine(today?.id)?.text).toBe(today?.text);
    expect(dailyLineForDate("2026-06-10", "en")).toEqual(today);
    // Shards without a table read the English line, same entry that day.
    expect(dailyLineForDate("2026-06-10", "fr")).toEqual(today);
    expect(dailyLineForDate("2026-06-10", "de")).toEqual(today);
    expect(dailyLineForDate("2026-06-10", "es")?.lang).toBe("es");
    expect(dailyLineForDate("2026-06-10", "ja")?.lang).toBe("ja");
    expect(dailyLineForDate("not-a-date", "en")).toBeNull();
    expect(dailyLineForDate("", "en")).toBeNull();
  });

  it("never repeats a shard's line within fourteen days", () => {
    for (const shard of ["en", "es", "ja"]) {
      const seen: string[] = [];
      for (let day = 0; day < 150; day += 1) {
        const line = dailyLineForDate(shiftedDays("2026-01-01", day), shard);
        expect(line?.text, `${shard} day ${day}`).toBeDefined();
        seen.push(line?.id ?? "");
      }
      for (let day = 14; day < seen.length; day += 1) {
        expect(seen.slice(day - 14, day), `${shard} day ${day}`).not.toContain(seen[day]);
      }
    }
  });
});
