// Public safety copy as data (plan 10, Gate B). The safety page renders
// this verbatim; content tests pin the load-bearing sentences (the 16+
// rule, block semantics, the stewards-cannot-reveal line, D-47 wording)
// so a copy edit cannot silently soften them. Quiet lowercase voice per
// DESIGN; no exclamation marks anywhere.

/** The v1 `reports.reason_code` list (plan 10 owns it, D-25): intake is
 * stitch-only and carries no client reason, so the server sets the
 * single code `unspecified` and stores no reporter note text. */
export const REPORT_REASON_CODES = ["unspecified"] as const;

export type ReportReasonCode = (typeof REPORT_REASON_CODES)[number];

/** D-24/R6: the one age rule, verbatim everywhere it appears. */
export const AGE_RULE_SENTENCE = "writers here are 16 or older.";

/** D-10/R10: block means hidden in your reading, not withheld. */
export const BLOCK_SEMANTICS_SENTENCE =
  "blocking hides a hand in your reading — it does not delete or withhold the text. hide and report is the remedy for abuse.";

/** D-31/D-08: stated plainly on the safety page and in the queue UI. */
export const STEWARDS_CANNOT_REVEAL_SENTENCE =
  "stewards cannot reveal writer ids.";

/** D-47: the honesty-bounded anonymity promise. */
export const ANONYMOUS_PROMISE_SENTENCE =
  "anonymous to other writers, forever; held under restricted access.";

export type ContentSection = {
  heading: string;
  paragraphs: string[];
};

export const SAFETY_INTRO =
  "how moderation works here, in plain words.";

export const SAFETY_SECTIONS: ContentSection[] = [
  {
    heading: "who moderates.",
    paragraphs: [
      "the people who moderate here are the founder and a small number of stewards the founder appoints. they work under those role names; moderation never publishes a steward's pen name.",
      "reports are read the same day they arrive. that is a target, not a promise.",
      STEWARDS_CANNOT_REVEAL_SENTENCE +
        " only the owner can, rarely, under recent sign-in, a daily cap, and an audit — and even then only a writer id, never an email address.",
    ],
  },
  {
    heading: "hiding, and what anonymous means.",
    paragraphs: [
      "a steward can hide a stitch, a whole thread, or a hand mark for every reader. hiding an opening stitch hides its thread. a hide can be undone by the owner.",
      ANONYMOUS_PROMISE_SENTENCE +
        " the house holds the one restricted record that joins a writer to a stitch, and it is not readable by the ordinary app, by stewards, or in any feed, search result, or payload.",
      "anonymous is a promise to other writers. it is not unlinkable by anyone: the restricted record exists, is access-logged when the owner uses it, and answers to lawful process.",
    ],
  },
  {
    heading: "age.",
    paragraphs: [
      AGE_RULE_SENTENCE,
      "every writer attests to this when claiming a pen name. there is no date-of-birth field and no region field anywhere in the house.",
    ],
  },
  {
    heading: "blocking.",
    paragraphs: [
      BLOCK_SEMANTICS_SENTENCE,
      "a block is per hand, per thread, and only in your reading. the blocked words still arrive with the thread; your desk sets them aside. if the words are abuse, report the stitch — that is the path that removes them for everyone.",
    ],
  },
  {
    heading: "no direct messages.",
    paragraphs: [
      "there are no direct messages here. a thread is the only way writers speak to each other, and every word in it is public to anyone who opens it.",
    ],
  },
  {
    heading: "how to report.",
    paragraphs: [
      "use report on the stitch itself. stewards see the words, how many reports arrived, and a weight for the reporters' account ages — never who reported, and never who wrote under a signature.",
      "reports are weighed, not merely counted. a burst of brand-new accounts does not outrank one established writer, and reports alone never hide anything: a steward reads, then hides or dismisses.",
      "if a hand is frightening you in one thread, block the hand there as well. blocking is instant and private; reporting is the slower, public remedy.",
    ],
  },
  {
    heading: "court orders.",
    paragraphs: [
      "what the restricted records hold can be compelled by lawful process; the house keeps as little as it can so there is little to compel.",
    ],
  },
];
