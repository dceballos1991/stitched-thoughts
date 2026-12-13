import type { ReactNode } from "react";
import Link from "next/link";
import { Glyph, IntentLink, Text, textActionClassName } from "@/ui";
import { NewThreadButton } from "@/features/compose";

// About (final copy): one reader, first person, plain sentences.
// Type only — no illustration, no colour beyond ink on paper. The
// three headings carry the app's title style; body is the reading
// serif; hairlines sit only between the three sections.

const INTRO: string[] = [
  "i made stitched thoughts because i want to become a better writer.",
  "the only way i know is to write every day, somewhere nobody is keeping score.",
  "so this is that place. a little writing, every day, with strangers or alone.",
];

const HOW: string[] = [
  "you get 100 words a day.",
  "spend them starting a thread, or adding a stitch of 1 to 50 words to someone else's.",
  "reading is free. writing needs only a pen name.",
];

const WHY: { label: string; body: string }[] = [
  {
    label: "100 words a day.",
    body: "a small limit makes it easy to start and possible to finish. it resets at midnight and never carries over.",
  },
  {
    label: "a stitch stays.",
    body: "once added, it can't be edited or deleted. you write forward, like a pen in a notebook, instead of polishing one line forever.",
  },
  {
    label: "you take turns.",
    body: "you can't add two stitches in a row to the same thread, and at most two per thread. you write from where someone else stopped. that's the exercise.",
  },
  {
    label: "no likes, no comments, no public counts.",
    body: "the only reply to a stitch is another stitch. keep is a bookmark only you can see. you write for the page, not for a number.",
  },
  {
    label: "named or anonymous.",
    body: "in each thread you choose: sign with your pen name, or write anonymously. anonymous is never linked back to you, so you can try things you wouldn't sign.",
  },
  {
    label: "today's line and the seed word.",
    body: "each morning there's half a sentence to finish and one word to use. both are optional. they're for days you sit down with nothing.",
  },
  {
    label: "kept days, and rest days.",
    body: "a day counts when you publish one stitch. two rest days a month cover a missed day. nothing nags you, and a missed day doesn't erase anything.",
  },
  {
    label: "strands.",
    body: "sometimes two people continue the same stitch. the thread splits into strands, up to three, each with its own ending. the map shows them side by side.",
  },
  {
    label: "knots.",
    body: "a strand ends at eight stitches or 500 words. the opener can end it sooner, once there are three. a finished piece is worth more than an endless one.",
  },
  {
    label: "your hand mark.",
    body: "draw a small mark once. it signs your named stitches, the way a signature would.",
  },
  {
    label: "the word garden.",
    body: "a page just for you. nothing you type there is published or leaves your device. plants grow as you type. use it to warm up, or on days you don't want anyone reading.",
  },
];

const COLOPHON_LINKS: { href: string; label: string }[] = [
  { href: "/privacy", label: "privacy." },
  { href: "/safety", label: "safety." },
  { href: "/terms", label: "terms." },
];

const colophonLinkClass =
  "inline-flex min-h-11 items-center font-mono text-meta text-ink-faint decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink hover:underline";

export function AboutLetter(): ReactNode {
  return (
    <article className="mx-auto max-w-column">
      <section aria-label="about.">
        <Text as="h1" variant="title">
          about.
        </Text>
        <div className="mt-6 flex flex-col gap-4">
          {INTRO.map((paragraph) => (
            <Text key={paragraph} variant="piece">
              {paragraph}
            </Text>
          ))}
          <Text variant="piece">— foxdi3</Text>
        </div>
      </section>

      <section aria-label="how it works." className="mt-14 border-t border-rule pt-10">
        <Text as="h2" variant="title">
          how it works.
        </Text>
        <div className="mt-6 flex flex-col gap-4">
          {HOW.map((paragraph) => (
            <Text key={paragraph} variant="piece">
              {paragraph}
            </Text>
          ))}
        </div>
      </section>

      <section aria-label="why it works this way." className="mt-14 border-t border-rule pt-10">
        <Text as="h2" variant="title">
          why it works this way.
        </Text>
        <div className="mt-8 flex flex-col gap-7">
          {WHY.map((item) => (
            <div key={item.label}>
              <Text as="h3" variant="piece" className="font-semibold">
                {item.label}
              </Text>
              <Text variant="piece" className="mt-1.5">
                {item.body}
              </Text>
            </div>
          ))}
        </div>
      </section>

      <div className="mt-14">
        <Text variant="piece">that&apos;s all of it.</Text>
        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
          <NewThreadButton variant="header" />
          <IntentLink href="/garden" className={textActionClassName()}>
            <Glyph name="leaf" />
            open the word garden
          </IntentLink>
        </div>
      </div>

      <footer className="mt-16 border-t border-rule pt-2">
        <nav aria-label="about this site" className="flex flex-wrap items-center gap-x-5">
          <span aria-current="page" className="inline-flex min-h-11 items-center font-mono text-meta text-ink">
            about.
          </span>
          {COLOPHON_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className={colophonLinkClass}>
              {link.label}
            </Link>
          ))}
        </nav>
      </footer>
    </article>
  );
}
