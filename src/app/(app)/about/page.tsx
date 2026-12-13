import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SITE_NAME, SITE_ORIGIN } from "@/features/seo/site";

// About (direction C, specimen book): what stitched thoughts is, one
// idea per plate, numbered, with a small drawing in the app's own
// thread language. Static and signed-out: no DB, no session, no
// client JS, so the page prerenders and streams (PPR-friendly).
// Every claim comes from docs/CONCEPT.md and src/domain rules:
// spool 100/day, stitch 1-50 words, forms locked by the opener,
// a strand knots at 8 stitches or 500 words, at most 2
// continuations per stitch and 3 strands per thread, signing is
// per thread, kept days with 2 silent freezes a month, a private
// keep, and the seed and daily line as offers, never duties.

const DESCRIPTION =
  "a few words a day, stitched together. the spool, the stitch, the thread, and the rest of the pieces, one by one.";

export const metadata: Metadata = {
  title: "about",
  description: DESCRIPTION,
  alternates: { canonical: "/about" },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_US",
    url: "/about",
    title: "about stitched thoughts",
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "about stitched thoughts",
    description: DESCRIPTION,
  },
};

function AboutJsonLd() {
  const data = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "about stitched thoughts",
    url: `${SITE_ORIGIN}/about`,
    description: DESCRIPTION,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
  };
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return <script type="application/ld+json">{json}</script>;
}

/* One specimen plate: a mono number, a serif heading, one or two
   lines of copy, and its small drawing. Phone-first stacked; from
   sm the drawing sits at the right of the words. */
function Plate({
  id,
  n,
  title,
  figure,
  children,
}: {
  id: string;
  n: string;
  title: string;
  figure: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 border-t border-rule pt-10">
      <div className="flex flex-col gap-6 sm:flex-row sm:gap-10">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-4">
            <span aria-hidden="true" className="font-mono text-meta text-ink-faint">
              {n}
            </span>
            <h2 id={`${id}-title`} className="font-serif text-title text-ink">
              {title}
            </h2>
          </div>
          <p className="mt-3 max-w-md font-mono text-ui leading-relaxed text-ink-soft">{children}</p>
        </div>
        <div className="shrink-0 sm:w-60">{figure}</div>
      </div>
    </section>
  );
}

const figureClass = "w-full max-w-sm sm:max-w-none";

/* Plate 01, the spool: one thread of a hundred words, spent along
   its length, with the day's end tied off at the right. */
function SpoolFigure(): ReactNode {
  const ticks = Array.from({ length: 11 }, (_, i) => 16 + i * 25.6);
  return (
    <div aria-hidden="true" data-specimen="spool" className={figureClass}>
      <svg viewBox="0 0 288 72" className="block h-auto w-full" fill="none">
        <line x1={16} y1={44} x2={272} y2={44} strokeWidth={2} strokeLinecap="round" className="stroke-rule-strong" />
        <line x1={16} y1={44} x2={174} y2={44} strokeWidth={2.5} strokeLinecap="round" className="stroke-ink" />
        {ticks.map((x) => (
          <line
            key={x}
            x1={x}
            y1={38}
            x2={x}
            y2={50}
            strokeWidth={1.5}
            strokeLinecap="round"
            className="stroke-rule-strong"
          />
        ))}
        <circle cx={272} cy={44} r={5} strokeWidth={2} className="fill-paper stroke-ink" />
        <text x={16} y={24} fontSize={11} className="fill-ink-faint font-mono">
          0
        </text>
        <text x={248} y={24} fontSize={11} className="fill-ink-faint font-mono">
          100
        </text>
      </svg>
      <p className="mt-1 font-mono text-micro text-ink-faint">words, from midnight to midnight.</p>
    </div>
  );
}

/* Plate 02, the stitch: a seam with one knot per hand, in turn,
   each knot numbered as the reading view numbers them. */
function StitchFigure(): ReactNode {
  const knots = [
    { thread: 1, y: 20, w: 168 },
    { thread: 2, y: 48, w: 118 },
    { thread: 3, y: 76, w: 188 },
  ] as const;
  return (
    <div aria-hidden="true" data-specimen="stitch" className={figureClass}>
      <svg viewBox="0 0 288 96" className="block h-auto w-full" fill="none">
        <line x1={36} y1={8} x2={36} y2={88} strokeWidth={1.5} className="stroke-rule-strong" />
        {knots.map((knot, i) => (
          <g key={knot.thread} data-thread={knot.thread}>
            <text x={20} y={knot.y + 4} fontSize={11} textAnchor="end" className="fill-ink-faint font-mono">
              {i + 1}
            </text>
            <circle cx={36} cy={knot.y} r={6} strokeWidth={2} className="fill-thread stroke-paper" />
            <line
              x1={56}
              y1={knot.y}
              x2={56 + knot.w}
              y2={knot.y}
              strokeWidth={3}
              strokeLinecap="round"
              className="stroke-ink-ghost"
            />
            <line
              x1={56}
              y1={knot.y + 9}
              x2={56 + knot.w * 0.55}
              y2={knot.y + 9}
              strokeWidth={3}
              strokeLinecap="round"
              className="stroke-rule"
            />
          </g>
        ))}
      </svg>
      <p className="mt-1 font-mono text-micro text-ink-faint">one knot, one hand, in turn.</p>
    </div>
  );
}

/* Plate 03, the thread: the reading view at rest, one continuous
   serif body on a hanging seam, the seam ending in a short dashed
   tail that waits for the next hand. */
function ThreadFigure(): ReactNode {
  const lines = [
    { thread: 1, text: "from the doorway, the light" },
    { thread: 2, text: "held on the water, and" },
    { thread: 3, text: "no one hurried home." },
  ] as const;
  return (
    <div aria-hidden="true" data-specimen="thread" className={figureClass}>
      <div className="relative flex flex-col">
        <span className="absolute bottom-4 left-2.5 top-3 border-l border-rule-strong" />
        {lines.map((line) => (
          <p key={line.thread} className="flex gap-3 pb-2.5 last:pb-0">
            <span className="relative w-5 shrink-0">
              <span data-thread={line.thread} className="relative z-10 mx-auto mt-1.5 block">
                <span className="block size-3 rounded-full border-2 border-paper bg-thread" />
              </span>
            </span>
            <span className="min-w-0 flex-1 font-serif text-ui italic text-ink-soft">{line.text}</span>
          </p>
        ))}
        <p className="flex gap-3" aria-hidden="true">
          <span className="relative block h-4 w-5 shrink-0">
            <span className="absolute left-1/2 top-0 h-4 -translate-x-1/2 border-l border-dashed border-rule-strong" />
          </span>
          <span />
        </p>
      </div>
      <p className="mt-2 font-mono text-micro text-ink-faint">an open thread, waiting.</p>
    </div>
  );
}

/* Plate 04, the strand: the fork fragment, drawn from the feed
   rail's own shapes. One trunk parts at a knot; each ending hangs
   a tassel, the knotted one tied with an ink bead. */
function StrandFigure(): ReactNode {
  return (
    <div aria-hidden="true" data-specimen="strand" className={figureClass}>
      <svg viewBox="0 0 288 124" className="block h-auto w-full" fill="none">
        <line x1={144} y1={4} x2={144} y2={38} strokeWidth={2} strokeLinecap="round" className="stroke-ink-soft" />
        <g data-thread={1}>
          <path
            d="M144 44 C 124 74, 92 84, 66 100"
            strokeWidth={2}
            strokeLinecap="round"
            className="stroke-thread"
          />
          <circle cx={66} cy={100} r={5} strokeWidth={2} className="fill-thread stroke-paper" />
          {[-4, 0, 4].map((offset) => (
            <line
              key={offset}
              x1={66 + offset}
              y1={106}
              x2={66 + offset * 1.5}
              y2={114}
              strokeWidth={1.5}
              strokeLinecap="round"
              className="stroke-thread"
            />
          ))}
          <circle cx={66} cy={118} r={3} className="fill-ink" />
        </g>
        <g data-thread={2}>
          <path
            d="M144 44 C 164 74, 196 84, 222 100"
            strokeWidth={2}
            strokeLinecap="round"
            className="stroke-thread"
          />
          <circle cx={222} cy={100} r={5} strokeWidth={2} className="fill-thread stroke-paper" />
          {[-4, 0, 4].map((offset) => (
            <line
              key={offset}
              x1={222 + offset}
              y1={106}
              x2={222 + offset * 1.5}
              y2={114}
              strokeWidth={1.5}
              strokeLinecap="round"
              className="stroke-thread"
            />
          ))}
        </g>
        <circle cx={144} cy={44} r={6} strokeWidth={2} className="fill-ink-soft stroke-paper" />
      </svg>
      <p className="mt-1 font-mono text-micro text-ink-faint">one stitch, two ways on.</p>
    </div>
  );
}

/* Plate 05, the reveal: the signature moment held still. One
   stitch washed in its hand's colour, the rest settled back. */
function RevealFigure(): ReactNode {
  return (
    <div aria-hidden="true" data-specimen="reveal" className={figureClass}>
      <div className="relative flex flex-col">
        <span className="absolute bottom-2 left-2.5 top-3 border-l border-rule-strong" />
        <p className="flex gap-3 pb-3">
          <span className="relative w-5 shrink-0">
            <span data-thread={1} className="relative z-10 mx-auto mt-1.5 block">
              <span className="block size-3 rounded-full border-2 border-paper bg-thread" />
            </span>
          </span>
          <span className="min-w-0 flex-1 font-serif text-ui italic text-ink-soft">
            from the doorway, the light
          </span>
        </p>
        <div className="flex gap-3 pb-3">
          <span className="relative w-5 shrink-0">
            <span data-thread={2} className="relative z-10 mx-auto mt-2 block">
              <span className="block size-3.5 rounded-full border-2 border-paper bg-thread" />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span data-thread={2} className="-mx-1 inline-block rounded-xs bg-thread/10 px-1 py-1">
              <span className="block font-serif text-ui italic text-ink">held on the water, and</span>
              <span className="mt-1 block font-mono text-micro">
                <span className="text-thread">anonymous</span>
                <span className="text-ink-faint"> · stitch 2 of 3</span>
              </span>
            </span>
          </span>
        </div>
        <p className="flex gap-3">
          <span className="relative w-5 shrink-0">
            <span data-thread={3} className="relative z-10 mx-auto mt-1.5 block">
              <span className="block size-3 rounded-full border-2 border-paper bg-thread" />
            </span>
          </span>
          <span className="min-w-0 flex-1 font-serif text-ui italic text-ink-soft">
            no one hurried home.
          </span>
        </p>
      </div>
      <p className="mt-2 font-mono text-micro text-ink-faint">one stitch, lifted out.</p>
    </div>
  );
}

/* Plate 06, the name: signed in the hand's thread colour, or
   anonymous with no mark at all. Inside one thread a hand keeps
   its colour; across threads an anonymous hand keeps nothing. */
function NameFigure(): ReactNode {
  return (
    <div aria-hidden="true" data-specimen="name" className={figureClass}>
      <div className="relative flex flex-col">
        <span className="absolute bottom-2 left-2.5 top-3 border-l border-rule-strong" />
        <p className="flex gap-3 pb-4">
          <span className="relative w-5 shrink-0">
            <span data-thread={1} className="relative z-10 mx-auto mt-1.5 block">
              <span className="block size-3 rounded-full border-2 border-paper bg-thread" />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span data-thread={1} className="whitespace-nowrap font-mono text-ui text-thread">
              moth light
            </span>
            <span className="block font-mono text-micro text-ink-faint">signed, in this thread.</span>
          </span>
        </p>
        <p className="flex gap-3">
          <span className="relative w-5 shrink-0">
            <span className="relative z-10 mx-auto mt-1.5 block">
              <span className="block size-3 rounded-full border-2 border-paper bg-rule-strong" />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="font-mono text-ui text-ink-faint">anonymous</span>
            <span className="block font-mono text-micro text-ink-faint">not signed, in this thread.</span>
          </span>
        </p>
      </div>
      <p className="mt-2 font-mono text-micro text-ink-faint">a name, or no name.</p>
    </div>
  );
}

/* Plate 07, kept days: a month of small marks. Ink dots are kept
   days, hollow rings are the two quiet freezes, the one vermilion
   seal is today. This is the page's only seal. */
function KeptFigure(): ReactNode {
  const month = [
    "kept", "kept", "kept", "kept", "kept", "kept", "kept", "kept", "kept", "kept",
    "missed",
    "kept", "kept", "kept", "kept", "kept", "kept",
    "bridged",
    "kept", "kept", "kept", "kept", "kept",
    "missed",
    "kept", "kept",
    "today",
  ] as const;
  return (
    <div aria-hidden="true" data-specimen="kept" className={figureClass}>
      <div className="flex max-w-56 flex-wrap items-center gap-2">
        {month.map((day, i) =>
          day === "kept" ? (
            <span key={i} className="size-2 rounded-full bg-ink" />
          ) : day === "today" ? (
            <span key={i} className="size-2 rounded-full bg-seal" />
          ) : day === "bridged" ? (
            <span key={i} className="size-2 rounded-full border border-ink bg-transparent" />
          ) : (
            <span key={i} className="size-1 rounded-full bg-rule-strong" />
          ),
        )}
      </div>
      <p className="mt-3 font-mono text-micro text-ink-faint">
        kept, bridged, missed, and today.
      </p>
    </div>
  );
}

/* Plate 08, the seed: a small plant grown from one stitch line,
   in the garden's moss dye. An offer, left to grow or not. */
function SeedFigure(): ReactNode {
  return (
    <div aria-hidden="true" data-specimen="seed" className={figureClass}>
      <svg viewBox="0 0 288 120" className="block h-auto w-full" fill="none">
        <line x1={40} y1={104} x2={248} y2={104} strokeWidth={1.5} strokeLinecap="round" className="stroke-rule-strong" />
        <g data-thread={3}>
          <path
            d="M144 104 C 139 82, 149 66, 144 46"
            strokeWidth={2}
            strokeLinecap="round"
            className="stroke-thread"
          />
          <path
            d="M145 68 C 118 64, 98 46, 92 22 C 120 27, 142 44, 145 68 Z"
            strokeWidth={1.5}
            className="fill-thread opacity-30 stroke-thread"
          />
          <path
            d="M146 54 C 170 46, 186 30, 191 10 C 166 15, 150 31, 146 54 Z"
            strokeWidth={1.5}
            className="fill-thread opacity-30 stroke-thread"
          />
          <circle cx={144} cy={40} r={6} strokeWidth={2} className="fill-thread stroke-paper" />
        </g>
        {[72, 96, 120, 172, 198, 220].map((x) => (
          <circle key={x} cx={x} cy={100} r={2} className="fill-ink-ghost" />
        ))}
      </svg>
      <p className="mt-1 font-mono text-micro text-ink-faint">planted, or left aside.</p>
    </div>
  );
}

/* Plate 09, the keep: the ribbon as it hangs on a card. Unkept it
   rests as a short pale outline; kept, it fills with ink and
   lengthens past its box, seen by its keeper alone. */
function KeepFigure(): ReactNode {
  return (
    <div aria-hidden="true" data-specimen="keep" className={figureClass}>
      <svg viewBox="0 0 288 96" className="block h-auto w-full" fill="none">
        <line x1={88} y1={10} x2={200} y2={10} strokeWidth={1.5} strokeLinecap="round" className="stroke-rule" />
        <path
          d="M118 10 h28 v34 l-14 -9 -14 9 Z"
          strokeWidth={1.5}
          className="fill-paper-raised stroke-rule-strong"
        />
        <path d="M154 10 h28 v72 l-14 -10 -14 10 Z" strokeWidth={1.5} className="fill-ink stroke-ink" />
      </svg>
      <p className="mt-1 font-mono text-micro text-ink-faint">kept, quietly, by you.</p>
    </div>
  );
}

const CONTENTS = [
  { id: "spool", n: "01", label: "spool" },
  { id: "stitch", n: "02", label: "stitch" },
  { id: "thread", n: "03", label: "thread" },
  { id: "strand", n: "04", label: "strand" },
  { id: "reveal", n: "05", label: "reveal" },
  { id: "name", n: "06", label: "name" },
  { id: "kept-days", n: "07", label: "kept days" },
  { id: "seed", n: "08", label: "seed" },
  { id: "keep", n: "09", label: "keep" },
] as const;

const quietLink =
  "font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";
const colophonLink =
  "font-mono text-meta text-ink-faint underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

export default function AboutPage(): ReactNode {
  return (
    <>
      <AboutJsonLd />
      <article>
        <header>
          <p className="font-mono text-micro uppercase tracking-widest text-ink-faint">
            a specimen book.
          </p>
          <h1 className="mt-3 font-serif text-title text-ink sm:text-display">
            about stitched thoughts.
          </h1>
          <p className="mt-4 max-w-md font-serif text-piece italic text-ink">
            a writing practice, written by many hands in turn, like renga.
          </p>
          <p className="mt-4 max-w-md font-mono text-ui text-ink-soft">
            you can only open a thread, or add a stitch to one. nine pieces follow, one idea
            to a plate.
          </p>
          <nav aria-label="on this page" className="mt-6 flex flex-wrap gap-x-5 gap-y-1">
            {CONTENTS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className="inline-flex min-h-11 items-center gap-2 font-mono text-meta text-ink-faint underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
              >
                <span aria-hidden="true">{item.n}</span>
                {item.label}
              </a>
            ))}
          </nav>
        </header>

        <div className="mt-14 flex flex-col gap-16">
          <Plate id="spool" n="01" title="the spool." figure={<SpoolFigure />}>
            one hundred words a day, to open and to stitch. reading is always free.
          </Plate>

          <Plate id="stitch" n="02" title="the stitch." figure={<StitchFigure />}>
            one to fifty words, added in turn. never twice running, and never taken back.
          </Plate>

          <Plate id="thread" n="03" title="the thread." figure={<ThreadFigure />}>
            story, poem, lyric, or fragment, chosen once by the opener. eight stitches, or five
            hundred words, knot a strand.
          </Plate>

          <Plate id="strand" n="04" title="the strand." figure={<StrandFigure />}>
            a stitch may continue two ways. a thread makes at most three strands.
          </Plate>

          <Plate id="reveal" n="05" title="the reveal." figure={<RevealFigure />}>
            tap a knot, and one stitch lifts out of the whole, in the colour of its hand.
          </Plate>

          <Plate id="name" n="06" title="the name." figure={<NameFigure />}>
            sign with a pen name, or stay anonymous. anonymous hands are never linked to a name.
          </Plate>

          <Plate id="kept-days" n="07" title="kept days." figure={<KeptFigure />}>
            one published stitch keeps the day. two quiet freezes a month bridge a miss.
          </Plate>

          <Plate id="seed" n="08" title="the seed." figure={<SeedFigure />}>
            a seed word, and one line a day, are offered as you write. take either, or neither.
          </Plate>

          <Plate id="keep" n="09" title="the keep." figure={<KeepFigure />}>
            keeping a thread is private, seen by you alone. the only public reply is a stitch.
          </Plate>
        </div>

        <section aria-labelledby="quiet-pages-title" className="mt-16 border-t border-rule pt-10">
          <h2 id="quiet-pages-title" className="font-mono text-micro uppercase tracking-widest text-ink-faint">
            quiet pages.
          </h2>
          <p className="mt-4 max-w-md font-mono text-ui text-ink-soft">
            the{" "}
            <Link href="/garden" className={quietLink}>
              word garden
            </Link>{" "}
            is a quiet page for writing alone. plants grow there from your typing, and nothing
            leaves the page unless you carry it out.
          </p>
          <p className="mt-4 max-w-md font-mono text-ui text-ink-soft">
            reading needs no account. to write, you choose a pen name, and sign each thread
            named or anonymous.
          </p>
          <p className="mt-6">
            <Link href="/" className={quietLink}>
              to the threads.
            </Link>
          </p>
        </section>

        <footer className="mt-16 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3 border-t border-rule pt-6">
          <p className="font-mono text-meta text-ink-faint">
            stitched thoughts. set in shippori mincho and geist mono, on washi paper.
          </p>
          <nav aria-label="house pages" className="flex flex-wrap gap-x-5 gap-y-2">
            <Link href="/privacy" className={colophonLink}>
              privacy.
            </Link>
            <Link href="/safety" className={colophonLink}>
              safety.
            </Link>
            <Link href="/terms" className={colophonLink}>
              terms.
            </Link>
          </nav>
        </footer>
      </article>
    </>
  );
}
