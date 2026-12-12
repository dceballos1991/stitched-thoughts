// Privacy + terms copy as data (plan 10, D-48). Founder/counsel supply
// final legal text before launch (README founder step 9); what lives
// here is the binding substance every ADR requires the copy to state —
// subprocessor regions (R12), the search-URL disclosure (P8/S31),
// observer timing and vendor access (S9/S23, D-47), block's accepted
// meaning (R10), hand-mark backup persistence (S16), and the retention
// table verbatim from plan 09's cleanup jobs. Content tests pin the
// subprocessor list and retention numbers.
import {
  AI_HIDE_PROVISIONAL_SENTENCE,
  ANONYMOUS_PROMISE_SENTENCE,
  BLOCK_SEMANTICS_SENTENCE,
  AGE_RULE_SENTENCE,
  type ContentSection,
} from "./safety-content";
import {
  MODERATION_CATEGORIES,
  type ModerationCategory,
} from "./moderate";

export type { ContentSection };

export const PRIVACY_INTRO =
  "what the house holds, who can reach it, and how long it stays.";

export type Subprocessor = {
  name: string;
  detail: string;
};

/** R12 founder defaults, verbatim in the privacy copy. */
export const SUBPROCESSORS: Subprocessor[] = [
  { name: "Neon", detail: "database (aws-us-east-1)" },
  { name: "Vercel", detail: "hosting (iad1)" },
  { name: "Resend", detail: "sign-in email" },
  { name: "PostHog US cloud", detail: "cookieless aggregate counts" },
  { name: "Sentry", detail: "scrubbed error codes and names" },
  { name: "Cloudflare Turnstile", detail: "bot check on sign-in pages" },
];

/**
 * M14: the AI-moderation subprocessor names are derived from the
 * configured model ids (the WP-B registry ids in `MODERATION_MODEL_T1` /
 * `MODERATION_MODEL_T2`), never hard-coded. The static `SUBPROCESSORS`
 * list above therefore carries no AI vendor; the privacy page appends
 * `moderationSubprocessorsForModelIds(configuredModerationModelIds(env))`
 * rows when a model is configured. Eval-only and excluded vendors
 * (M11/M15) never appear: `openrouter` serves eval runs only, and
 * DeepSeek, Gemini, and Perspective are excluded outright.
 */
const MODERATION_VENDOR_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  deepinfra: "DeepInfra",
  groq: "Groq",
  mistral: "Mistral",
  meta: "Meta",
};

const MODERATION_VENDOR_EXCLUDED = new Set([
  "openrouter",
  "deepseek",
  "gemini",
  "google",
  "perspective",
]);

export function moderationVendorNameForModelId(
  modelId: string,
): string | null {
  const prefix = modelId.split("/")[0]?.trim().toLowerCase() ?? "";
  if (!prefix || MODERATION_VENDOR_EXCLUDED.has(prefix)) return null;
  const known = MODERATION_VENDOR_NAMES[prefix];
  if (known) return known;
  return prefix.charAt(0).toUpperCase() + prefix.slice(1);
}

/** Deduplicated vendor names for a set of registry ids, first-seen order. */
export function moderationVendorsForModelIds(
  modelIds: readonly (string | undefined | null)[],
): string[] {
  const vendors: string[] = [];
  for (const modelId of modelIds) {
    if (!modelId) continue;
    const name = moderationVendorNameForModelId(modelId);
    if (name && !vendors.includes(name)) vendors.push(name);
  }
  return vendors;
}

export function moderationSubprocessorsForModelIds(
  modelIds: readonly (string | undefined | null)[],
): Subprocessor[] {
  return moderationVendorsForModelIds(modelIds).map((name) => ({
    name,
    detail: "AI moderation of stitch texts",
  }));
}

export type ModerationEnvLike = {
  MODERATION_MODEL_T1?: string | undefined;
  MODERATION_MODEL_T2?: string | undefined;
};

export function configuredModerationModelIds(
  env: ModerationEnvLike,
): string[] {
  const ids: string[] = [];
  for (const id of [env.MODERATION_MODEL_T1, env.MODERATION_MODEL_T2]) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Base subprocessors plus the registry-derived AI vendor rows (M14). */
export function subprocessorListForEnv(env: ModerationEnvLike): Subprocessor[] {
  return [
    ...SUBPROCESSORS,
    ...moderationSubprocessorsForModelIds(configuredModerationModelIds(env)),
  ];
}

/**
 * Writer-facing hide sentences by moderation category (plan 20 writer
 * copy, item 10). Category-level only: no reason codes, scores, or
 * model text ever reach the writer. WP-D's bell rendering maps
 * `notifications.moderation_category` through this table.
 */
export const MODERATION_CATEGORY_SENTENCES: Record<
  ModerationCategory,
  string
> = {
  "legal-dox": "hidden because it reads as a real person's private details.",
  "legal-threat":
    "hidden because it reads as a threat aimed at a real person.",
  "legal-minor":
    "hidden because it reads as sexual content involving a minor.",
  "legal-harassment":
    "hidden because it reads as targeted harassment of a real person.",
  "spam-repeat": "hidden as advertising or repeated posting.",
  "not-writing": "hidden because it did not read as writing with the thread.",
  graphic:
    "hidden because the explicit detail was the point of it, not the writing.",
  "second-read-kept": "the second read kept your words. you can publish them now.",
};

/** The second-read route stated beside every hide sentence. */
export const MODERATION_HIDE_APPEAL_SENTENCE =
  "a steward reads every hidden stitch again on request — report the stitch to ask.";

export function moderationCategorySentence(
  category: ModerationCategory,
): string {
  return MODERATION_CATEGORY_SENTENCES[category];
}

/** Every frozen category has exactly one sentence (compile-time pairing). */
export const MODERATION_CATEGORY_SENTENCE_KEYS: readonly ModerationCategory[] =
  MODERATION_CATEGORIES;

/**
 * Terms-bump slot for the AI-processing clause (D-24, plan 20). The
 * claimed terms version is `v1` today (`src/lib/auth/claim-action.ts`);
 * at counsel adoption the founder bumps it to this value and writers
 * re-attest. WP-F states the slot; the bump itself is founder-owned.
 */
export const TERMS_VERSION_WITH_AI_CLAUSE = "v2";

export type RetentionRow = {
  rows: string;
  rule: string;
};

/** Plan 09's retention table, verbatim (the publishable text). */
export const RETENTION_ROWS: RetentionRow[] = [
  {
    rows: "session / verification",
    rule: "deleted once expires_at has passed",
  },
  { rows: "email_log", rule: "deleted when older than 30 days" },
  { rows: "job_runs", rule: "deleted when older than 90 days" },
  {
    rows: "rate_limit_windows",
    rule: "deleted once expires_at passes (48 hours after the window ends)",
  },
  {
    rows: "reports",
    rule: "reporter_id set NULL 90 days after a dismissed/actioned report; the row is kept; open reports untouched",
  },
  {
    rows: "moderation attempts",
    rule: "deleted when older than 90 days; text is never stored, and a turned-away attempt carries no writer link",
  },
  {
    rows: "moderation verdicts",
    rule: "kept while the stitch stands; purged with the stitch or when their writer deletes their account",
  },
  {
    rows: "moderation review jobs",
    rule: "deleted when older than 90 days after finishing; a live job for a standing stitch is kept",
  },
  {
    rows: "moderation text cache",
    rule: "hash-only entries with no text; stale prompt-version entries purged by cleanup",
  },
  {
    rows: "second-read submissions",
    rule: "deleted when older than 90 days; these are the only moderation rows that hold submitted words, for stewards only",
  },
  {
    rows: "rejected-at-write text",
    rule: "never stored server-side; the turned-away words stay on the writer's device",
  },
  {
    rows: "hand_marks versions",
    rule: "deleted when older than 30 days, not any writer's current mark, and pinned by no stitch",
  },
  {
    rows: "notifications",
    rule: "deleted when read more than 12 months ago; unread rows kept",
  },
  {
    rows: "audit_log",
    rule: "never purged in v1; retained pending counsel direction",
  },
  {
    rows: "email_suppressions",
    rule: "never deleted (must outlive the 30-day email_log purge)",
  },
];

export const PRIVACY_SECTIONS: ContentSection[] = [
  {
    heading: "the restricted record.",
    paragraphs: [
      ANONYMOUS_PROMISE_SENTENCE,
      "one restricted record joins each stitch to its writer. it sits outside the ordinary database grants: the running app cannot read it, stewards cannot read it, and no payload, feed, or search result carries it. only the owner can open it, rarely, under recent sign-in, a daily cap, and a keyed audit, and every such opening sends the founder an alert.",
      "the house never says unlinkable by anyone. participant timing, thread colours, and daily snapshot changes can still correlate at this scale; that residual is disclosed here rather than claimed away.",
    ],
  },
  {
    heading: "timing and metadata.",
    paragraphs: [
      "anyone can watch the public feeds and search and learn the minute a stitch landed. form, language, tags, counts, and that minute can cluster one writer's threads. timestamps are stored to the minute, never finer, and feed order is salted per writer — but sustained watching can still learn things. that is the accepted shape of a public house.",
    ],
  },
  {
    heading: "search words sit in the address.",
    paragraphs: [
      "words typed into search travel as /search?q=… in the page address. they persist in your browser history and in platform request logs. log retention on those platforms is set to the minimum they allow. search is server-side only; nothing is sent to an analytics vendor.",
    ],
  },
  {
    heading: "vendors see aggregates, not words.",
    paragraphs: [
      "PostHog and Sentry receive only hour-bucketed aggregate events and scrubbed error codes and names. they never receive stitch text, search words, thread titles, or writer-to-stitch pairings. analytics are cookieless, with no autocapture and no pageviews, and a do-not-track signal turns them off.",
      "one vendor is the exception, and it is named for what it is: the vendor behind the configured automated-moderation model, listed with the subprocessors below whenever a model is configured. that vendor receives stitch texts only, as the automated moderation section below states in full. until the founder records zero-retention terms with that vendor, its standard retention for API content applies; seeking those terms is a pending founder step before automated enforcement begins.",
    ],
  },
  {
    heading: "blocking, honestly.",
    paragraphs: [
      BLOCK_SEMANTICS_SENTENCE,
      "blocked text remains present in thread payloads by design, because colours, reading anchors, and knots assume the whole thread. blocking protects your reading; hiding protects everyone.",
    ],
  },
  {
    heading: "hand marks and backups.",
    paragraphs: [
      "a hand mark's strokes persist in database backups until the backup window expires, even after the mark is cleared. clearing removes the mark from every stitch at once; it cannot reach into backups already taken.",
    ],
  },
  {
    heading: "legal requests.",
    paragraphs: [
      "send legal and privacy requests to the founder. a preservation or legal hold overrides self-deletion until it is released. the contact address is set by the founder before launch and recorded here.",
    ],
  },
  {
    heading: "automated moderation.",
    paragraphs: [
      "automated moderation sends stitch texts to the configured model vendor and nothing that names a writer. the first read sees the new stitch, the stitch before it, whether the two share a hand, the thread form, and — for an opening — its title and tags. the second read sees the visible thread with hand numbers, never pen names, account ids, emails, network addresses, or times. report summaries sent to the second read carry a weight tier and a capped weight only, never who reported.",
      "a stitch turned away at the first read is not stored: only an attempt count stays, with no words, no writer link, and a 90-day clock. the one exception is a second read a writer asks for: those submitted words are held for stewards only and deleted within 90 days. " +
        AI_HIDE_PROVISIONAL_SENTENCE +
        " a steward's own hide is undone by the owner.",
      "the honest residuals: a stitch may disappear a few minutes after posting if the second read hides it; bell quotes already shown before a hide are not recalled; and a vendor can still correlate call timing with its own account metadata despite this minimisation, which no setting here can prevent.",
    ],
  },
];

export const TERMS_INTRO = "the terms of the house, in plain words.";

export const TERMS_SECTIONS: ContentSection[] = [
  {
    heading: "who may write.",
    paragraphs: [
      AGE_RULE_SENTENCE,
      "claiming a pen name includes an explicit attestation to that rule and acceptance of these terms. the claimed terms version and attestation time are stored with the pen name.",
    ],
  },
  {
    heading: "names and signatures.",
    paragraphs: [
      "every stitch is signed named or anonymous, stitch by stitch. a named stitch carries your pen name as a snapshot; an anonymous stitch carries no pen name and no hand mark. deleting your account anonymises your named stitches and retires your pen name forever: the same email may register anew, but the old pen name is never reusable.",
    ],
  },
  {
    heading: "moderation.",
    paragraphs: [
      "the founder and stewards may hide a stitch, thread, or hand mark, dismiss reports, or ban a writer, at their judgement, with an internal reason recorded. hides are reversible by the owner. stewards cannot reveal which writer stands behind a stitch; the owner's rare, audited reveal is described on the safety page.",
      "automated moderation reads every stitch under the safety page policy, as described in the privacy page automated moderation section. " +
        AI_HIDE_PROVISIONAL_SENTENCE +
        " a steward's own hide is undone by the owner. these terms carry the automated-processing clause at version " +
        TERMS_VERSION_WITH_AI_CLAUSE +
        ": writers still here when it takes effect are asked to re-attest under the new version.",
    ],
  },
  {
    heading: "drafts stay yours.",
    paragraphs: [
      "drafts never leave your device. nothing unsent is stored by the house, and a draft lost to a failed save is the house's fault to report plainly, never silently.",
    ],
  },
  {
    heading: "the house changes.",
    paragraphs: [
      "these terms may change; writers still here when they do are asked to re-attest under the new version. the safety and privacy pages carry the same commitments in fuller words.",
    ],
  },
];
