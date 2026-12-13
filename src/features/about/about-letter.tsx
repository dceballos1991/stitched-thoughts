import type { ReactNode } from "react";
import Link from "next/link";
import { MarginPlant } from "./margin-plant";
import { SignatureMark } from "./signature-mark";
import { StartThreadLink } from "./start-thread-link";
import type { BorderSpeciesName, PlantKind } from "@/features/garden/plants";

// Direction A: a letter from the makers, set like a book page in the
// reading serif. The copy states only what the product does (spool,
// stitch, strand, knot, keep, kept days, pen name, seed, today's
// line, the word garden — docs/CONCEPT.md); the numbers are the
// house rules. Margin plants are the garden renderer's own brush
// work, at rest, in the gutters on wide screens and as small
// inline growth at two rests below wide.

type Movement = {
  head: string;
  paragraphs: string[];
  /** a wide-screen margin plant for this movement, when it has one */
  plant?: {
    kind: PlantKind;
    species: BorderSpeciesName;
    seedText: string;
    word: string;
    side: "left" | "right";
  };
};

const MOVEMENTS: Movement[] = [
  {
    head: "a line at a time.",
    paragraphs: [
      "each day brings a small spool: a hundred words, and no more. a stitch is short — up to fifty words — because short is enough to change where a piece is going. you may open a thread, as a story, a poem, a lyric, or a fragment. or you may add a stitch to someone else's. that is the whole of the writing here, and reading is always free.",
    ],
    plant: { kind: "grass", species: "bush", seedText: "about-opening", word: "together", side: "left" },
  },
  {
    head: "many hands, in turn.",
    paragraphs: [
      "a thread is written like renga, in turn. no one writes twice in a row, and no stitch can be edited or taken back once it is published, so every line stands as it was meant. a strand knots at eight stitches, or five hundred words. some threads split into strands, and each strand can be read to its own ending, then knotted when it feels complete.",
    ],
  },
  {
    head: "one stitch lifts out.",
    paragraphs: [
      "the reading view stays clean: one continuous piece of text, a fine seam down the margin, a small knot where each stitch begins. tap a knot, and one stranger's stitch quietly lifts out of the whole, in its own colour. then it settles back, and the thread is one again.",
    ],
    plant: { kind: "bud", species: "flower", seedText: "about-reveal", word: "rain", side: "right" },
  },
  {
    head: "kept, quietly.",
    paragraphs: [
      "there are no likes here, and nothing to win. the only public reply to a stitch is a stitch of your own. when words move you, you can keep the thread — a private mark, seen by no one else. a day is kept when you publish a single stitch. a missed day is never named a failure, and there are no streaks to lose.",
    ],
  },
  {
    head: "named, or anonymous.",
    paragraphs: [
      "your account is one pen name. then, thread by thread, you choose how to sign: named, or anonymous. anonymous is forever. it cannot be claimed, linked, or traced back to you, and it counts just the same, toward your spool and your kept days. across threads, no one can tell whose anonymous hand it was.",
    ],
    plant: { kind: "grass", species: "grass", seedText: "about-anonymous", word: "quietly", side: "left" },
  },
  {
    head: "no pressure.",
    paragraphs: [
      "a seed word may nudge you each morning, and today's line may open a door. both are invitations, and ignoring either costs nothing. drafts rest on this device until you return to them. there is also a word garden, a quiet page where the margins grow a little as you write — the small brush plants beside this letter are kin to that page. short is fine. beginning is enough.",
    ],
  },
];

const HOUSE_RULES =
  "the house rules, briefly. a hundred words a day, renewed at midnight. a stitch of up to fifty words. eight stitches to a strand, then it knots. reading is free, always.";

const COLOPHON_LINKS: { href: string; label: string }[] = [
  { href: "/privacy", label: "privacy." },
  { href: "/safety", label: "safety." },
  { href: "/terms", label: "terms." },
];

const colophonLinkClass =
  "inline-flex min-h-11 items-center font-mono text-meta text-ink-faint decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink hover:underline";

/** The seam ornament between movements: a hairline, one resting knot, a hairline. */
function SeamRest(): ReactNode {
  return (
    <div aria-hidden="true" className="flex items-center gap-3">
      <span className="h-px flex-1 bg-rule" />
      <span className="size-1.5 rounded-full bg-rule-strong" />
      <span className="h-px flex-1 bg-rule" />
    </div>
  );
}

/** A small inline plant at a rest below wide, where margins have no room. */
function InlinePlant({
  kind,
  species,
  seedText,
  word,
}: {
  kind: PlantKind;
  species: BorderSpeciesName;
  seedText: string;
  word: string;
}): ReactNode {
  return (
    <div aria-hidden="true" className="flex justify-center wide:hidden">
      <div className="h-24 w-16">
        <MarginPlant kind={kind} species={species} seedText={seedText} word={word} line={2} tier={1.15} />
      </div>
    </div>
  );
}

export function AboutLetter(): ReactNode {
  return (
    <article className="mx-auto max-w-column">
      <header>
        <p className="font-mono text-micro uppercase tracking-wide text-ink-faint">
          a letter from the makers.
        </p>
        <h1 className="mt-4 font-serif text-display text-ink">about stitched thoughts.</h1>
        <p className="mt-4 font-serif text-title italic text-ink-soft">
          a few words a day, stitched together.
        </p>
      </header>

      <div className="mt-12 flex flex-col gap-10">
        <p className="font-serif text-piece text-ink">
          we made this place for a small kind of writing. not a page with an audience waiting,
          and not a feed that asks to be kept up with. a thread, instead — opened by one
          person, and continued a line at a time by many hands. if you have ever wanted to
          write, but not to be watched writing, this is for you.
        </p>

        {MOVEMENTS.map((movement, index) => (
          <div key={movement.head} className="flex flex-col gap-10">
            <SeamRest />
            <section className="relative" aria-label={movement.head}>
              {movement.plant ? (
                <div
                  aria-hidden="true"
                  className={`absolute top-0 hidden h-44 w-20 wide:block ${
                    movement.plant.side === "left" ? "-left-20" : "-right-20"
                  }`}
                >
                  <MarginPlant
                    kind={movement.plant.kind}
                    species={movement.plant.species}
                    seedText={movement.plant.seedText}
                    word={movement.plant.word}
                    side={movement.plant.side}
                    line={4}
                  />
                </div>
              ) : null}
              <h2 className="font-serif text-title text-ink">{movement.head}</h2>
              {movement.paragraphs.map((paragraph) => (
                <p key={paragraph} className="mt-4 font-serif text-piece text-ink">
                  {paragraph}
                </p>
              ))}
            </section>
            {index === 1 ? (
              <InlinePlant kind="bud" species="flower" seedText="about-rest-bud" word="morning" />
            ) : null}
            {index === 3 ? (
              <InlinePlant kind="grass" species="bush" seedText="about-rest-bush" word="together" />
            ) : null}
          </div>
        ))}

        <div className="border-t border-rule pt-5">
          <p className="font-mono text-meta leading-relaxed text-ink-soft">{HOUSE_RULES}</p>
        </div>

        <div className="flex flex-col gap-10">
          <p className="font-serif text-piece text-ink">
            thank you for reading slowly. the house is quiet, the threads are open, and one of
            them is waiting for its next line.
          </p>

          <div className="flex flex-col items-start gap-3">
            <SignatureMark />
            <p className="font-mono text-meta text-ink-faint">the makers of stitched thoughts.</p>
          </div>

          <div>
            <StartThreadLink />
            <p className="mt-3 font-mono text-meta text-ink-faint">
              reading is free. writing asks only for a pen name.
            </p>
          </div>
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
