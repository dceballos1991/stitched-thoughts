// openThread core (plan 05): title/tags/form/language validation,
// then the shared publish transaction in open mode. Tags are set
// once here and immutable afterwards; the seed word is copied from
// the seeds table for (today UTC, lang) when the opener chose it.
import { StitchedError } from "@/data/errors";
import {
  detectLanguage,
  normalizeTag,
  primaryLanguageSubtag,
  validateTags,
} from "@/domain/rules";
import type { Form, Thread } from "@/domain/types";
import { asStitchedError } from "./errors-map";
import {
  checkDailyAllow,
  postPublish,
  prepareModeration,
  recordBurstAttempt,
  recordRolledBackAttempt,
  runPublish,
  utcDateKey,
  validateOpenTitle,
  validatePublishText,
  validateSignature,
  type Counted,
  type PublishModeration,
  type WriteDeps,
} from "./stitch";

export type OpenThreadInput = {
  form: Form;
  title: string | null;
  text: string;
  signature: "named" | "anonymous";
  useSeed: boolean;
  tags: string[];
  lang?: string;
  clientMutationId: string;
};

const FORMS: ReadonlySet<string> = new Set(["story", "poem", "lyric", "fragment"]);

/** Validated BCP-47 primary override, else auto-detection from the text. */
export function resolveThreadLang(override: string | undefined, text: string): string {
  if (override !== undefined) {
    const primary = primaryLanguageSubtag(override);
    if (/^[a-z]{2,3}$/.test(primary)) return primary;
  }
  return detectLanguage(text);
}

/** Forgiving per-tag normalisation, then the strict domain check. */
export function normalizeOpenTags(rawTags: readonly string[]): string[] {
  const normalized: string[] = [];
  for (const raw of rawTags ?? []) {
    const tag = normalizeTag(raw);
    if (tag === null) throw new StitchedError("invalid-tags");
    normalized.push(tag);
  }
  if (!validateTags(normalized).ok) throw new StitchedError("invalid-tags");
  return normalized;
}

export async function openThreadCore(
  input: OpenThreadInput,
  deps: WriteDeps,
): Promise<Thread> {
  const route = "open-thread";
  let moderation: PublishModeration | null = null;
  let counted: Counted | null = null;
  try {
    await recordBurstAttempt(deps, "publish-burst");
    await checkDailyAllow(deps, "publish-writer");
    await checkDailyAllow(deps, "thread-open-writer");
    if (!FORMS.has(input.form)) throw new StitchedError("unknown");
    const signature = validateSignature(input.signature);
    counted = validatePublishText(input.text);
    const title = validateOpenTitle(input.title);
    const tags = normalizeOpenTags(input.tags ?? []);
    const lang = resolveThreadLang(input.lang, input.text);
    const nowPre = deps.now ?? new Date();

    // Tier-1 before BEGIN (plan 20): title/tags judge with the opening.
    moderation = await prepareModeration(deps, route, {
      mode: "open",
      text: input.text,
      counted,
      clientMutationId: input.clientMutationId,
      open: { form: input.form, title, tags },
    });

    let seedWord: string | null = null;
    if (input.useSeed) {
      const seedRows = (await deps.sql`
        select word from seeds
        where date = ${utcDateKey(nowPre)}::date and lang = ${lang}
        limit 1`) as unknown as { word: string }[];
      seedWord = seedRows[0]?.word ?? null;
    }

    const outcome = await runPublish(
      deps,
      {
        mode: "open",
        counted,
        text: input.text,
        signature,
        clientMutationId: input.clientMutationId,
        open: { form: input.form, title, lang, tags, seedWord },
        ...(moderation !== null ? { moderation } : {}),
      },
      nowPre,
    );
    await postPublish(deps, route, outcome, signature, counted.units);
    if (moderation?.disposition === "quarantine") {
      throw new StitchedError("second-read");
    }
    if (outcome.thread === null) throw new StitchedError("unknown");
    return outcome.thread;
  } catch (error) {
    if (counted !== null) {
      await recordRolledBackAttempt(deps, route, moderation, counted, error);
    }
    throw asStitchedError(error, route);
  }
}
