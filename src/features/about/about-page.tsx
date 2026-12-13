// About stitched thoughts (direction B: how it works, shown not told).
// A short intro, a gently scrolling walkthrough of the real ideas — a
// stitch, a thread, the spool, strands and the branch map, knotting
// and keeping, today's line and seed, rest days, hand marks, the word
// garden — then a short close. Each stop shows a small piece of the
// real thing beside one or two plain sentences. The page is static:
// server markup plus two small interactive pieces (the stitch lift
// and the strand map), so it loads fast signed in or out.

import type { ReactNode } from "react";
import { IntentLink, Text } from "@/ui";
import { Reveal } from "./reveal";
import { RevealDemo } from "./reveal-demo";
import { StrandsDemo } from "./strands-demo";
import {
  GardenDemo,
  HandMarksDemo,
  KeptDaysDemo,
  KnottedDemo,
  SpoolDemo,
  ThreadCardDemo,
  TodayDemo,
} from "./static-demos";

function Stop({
  id,
  label,
  title,
  demo,
  caption,
  children,
}: {
  id: string;
  label: string;
  title: string;
  demo: ReactNode;
  caption?: string;
  children: ReactNode;
}): ReactNode {
  return (
    <Reveal>
      <section aria-labelledby={`about-${id}`} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="font-mono text-micro uppercase text-ink-faint">{label}</p>
          <h2 id={`about-${id}`} className="font-serif text-title text-ink">
            {title}
          </h2>
        </div>
        {demo}
        {caption !== undefined ? (
          <p className="font-mono text-meta text-ink-faint">{caption}</p>
        ) : null}
        {children}
      </section>
    </Reveal>
  );
}

function Copy({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="flex max-w-prose flex-col gap-3">
      <Text variant="ui" className="text-ink-soft">
        {children}
      </Text>
    </div>
  );
}

const doorLink =
  "inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

export function AboutPage(): ReactNode {
  return (
    <div className="flex flex-col gap-14 pb-4">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-micro uppercase text-ink-faint">how it works.</p>
        <h1 className="font-serif text-display text-ink">about stitched thoughts.</h1>
        <p className="font-serif text-piece text-ink">a writing practice disguised as a timeline.</p>
        <Text variant="ui" className="max-w-prose text-ink-soft">
          each day brings a small spool of words. you open a thread, or add a stitch to someone
          else&apos;s, and the words pass from hand to hand in turn.
        </Text>
        <p className="font-mono text-meta text-ink-faint">
          the pieces below are the real thing, kept small. tap a knot, pick a strand ending, stay
          a while.
        </p>
      </header>

      <Stop
        id="stitch"
        label="a stitch."
        title="one small piece at a time."
        demo={<RevealDemo />}
        caption="tap a knot to lift one stitch out of the whole."
      >
        <Copy>
          a stitch is one to fifty words. once added, it stays. there is no editing or removing it
          later. hands take turns: never two stitches in a row by the same hand, and at most two
          stitches per hand in one thread.
        </Copy>
        <Copy>
          write named, or stay anonymous in that thread. inside one thread the colours show who
          wrote what. across threads, anonymous is never linked back to you.
        </Copy>
      </Stop>

      <Stop id="thread" label="a thread." title="opened by one hand, continued by many." demo={<ThreadCardDemo />}>
        <Copy>
          the opener picks a form: story, poem, lyric, or fragment. a title is optional, up to six
          words. without one, the opening words stand in, italic.
        </Copy>
      </Stop>

      <Stop id="spool" label="the spool." title="a hundred words a day." demo={<SpoolDemo />}>
        <Copy>
          one pool of a hundred words covers opening and stitching. a new spool arrives at local
          midnight. nothing carries over, and nothing can be bought.
        </Copy>
      </Stop>

      <Stop
        id="strands"
        label="strands."
        title="sometimes a thread splits."
        demo={<StrandsDemo />}
        caption="pick an ending to read down that strand."
      >
        <Copy>
          sometimes two continuations follow one stitch. each way becomes a strand, and a thread
          holds up to three. the map shows every ending at once. reading follows one path at a
          time.
        </Copy>
      </Stop>

      <Stop id="knotting" label="knotting." title="when a thread is finished." demo={<KnottedDemo />}>
        <Copy>
          a strand knots at eight stitches or five hundred words. the opener can knot sooner, once
          three stitches are in. a thread is knotted when every strand has closed.
        </Copy>
        <Copy>
          keep is a private bookmark, seen by nobody else. there are no likes, no comments, and
          no public counts. the only reply is a stitch.
        </Copy>
      </Stop>

      <Stop id="today" label="today." title="a line and a word, every day." demo={<TodayDemo />}>
        <Copy>
          today&apos;s line arrives each morning, mid-sentence, the same for every reader in your
          language. continue it, or leave it. its words cost no spool.
        </Copy>
        <Copy>
          the seed is one word, with its meaning beside it. use either, use neither. publishing
          any stitch keeps the day.
        </Copy>
      </Stop>

      <Stop
        id="kept-days"
        label="kept days."
        title="rest days, quietly."
        demo={<KeptDaysDemo />}
        caption="ink for a written day. a ring for a rest day. the seal marks today."
      >
        <Copy>
          a day is kept when you publish at least one stitch. two rest days every month quietly
          bridge a missed day. nothing is announced, and there is no streak to lose.
        </Copy>
        <Copy>when a run breaks, it simply starts again. your kept days never come off.</Copy>
      </Stop>

      <Stop id="hand-marks" label="hand marks." title="a mark in your own hand." demo={<HandMarksDemo />}>
        <Copy>
          draw a small mark once, in your own hand. it sits beside your named stitches, and again
          at the end of a knotted thread. anonymous hands leave no mark.
        </Copy>
      </Stop>

      <Stop id="garden" label="the word garden." title="a quiet page, just to write." demo={<GardenDemo />}>
        <Copy>
          the word garden is not a thread, and nothing needs finishing. type anything, and the
          margins grow from your typing. your words rest on this device, and nowhere else.
        </Copy>
      </Stop>

      <Reveal>
        <section aria-labelledby="about-close" className="flex flex-col gap-4 border-t border-rule pt-10">
          <h2 id="about-close" className="font-serif text-title text-ink">
            that is most of it.
          </h2>
          <Text variant="ui" className="max-w-prose text-ink-soft">
            read freely. write a little. short is fine. once added, a stitch stays, and that is
            enough.
          </Text>
          <div className="flex flex-wrap gap-x-8 gap-y-1">
            <IntentLink href="/" className={doorLink}>
              start a thread.
            </IntentLink>
            <IntentLink href="/garden" className={doorLink}>
              visit the word garden.
            </IntentLink>
          </div>
        </section>
      </Reveal>
    </div>
  );
}
