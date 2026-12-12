// Privacy + terms copy as data (plan 10, D-48). Founder/counsel supply
// final legal text before launch (README founder step 9); what lives
// here is the binding substance every ADR requires the copy to state —
// subprocessor regions (R12), the search-URL disclosure (P8/S31),
// observer timing and vendor access (S9/S23, D-47), block's accepted
// meaning (R10), hand-mark backup persistence (S16), and the retention
// table verbatim from plan 09's cleanup jobs. Content tests pin the
// subprocessor list and retention numbers.
import {
  ANONYMOUS_PROMISE_SENTENCE,
  BLOCK_SEMANTICS_SENTENCE,
  AGE_RULE_SENTENCE,
  type ContentSection,
} from "./safety-content";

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
