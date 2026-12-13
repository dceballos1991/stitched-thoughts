"use client";

// Dev-only specimen sheet for the botanical plate postcard: the same
// three writings (a 60-word poem, a 400-word page, a 1,500-word
// session) rendered as plates in every shape, plus the previous
// export for comparison. Palettes: the plate's own light paper by
// default; ?palette=screen follows the page theme, so a dark-scheme
// capture shows the night variant. Canvases carry data-sample ids
// for scripted capture.
import { useEffect, useRef } from "react";
import { Text } from "@/ui";
import { readGardenFonts, readGardenPalette, renderGardenCanvas } from "./export-png";
import {
  PLATE_FORMATS,
  readPlatePalette,
  renderPlateCanvases,
  type PlateFormatId,
  type PlatePalette,
} from "./postcard";
import {
  mulberry32,
  plantForNewline,
  plantForPunct,
  plantForWord,
  seedFromString,
  starterPlants,
  type Plant,
} from "./plants";

export const SAMPLE_POEM = `the ferry light stayed on after the gulls came in,
and the harbour kept one lamp lit for the late boats.

i walked the tide line where the morning left its washing —
shells, a glove, newspaper soft as cloth.

nothing came home worth carrying,
except the clear sentence the water said twice — stay.
stay, and let light stay.`;

export const SAMPLE_PAGE = `this morning the kitchen window was white with frost, and the kettle took its time. i stood there with both hands around a mug, watching the harbour disappear and come back as the mist moved. the boats were still knocking against the pier below, patient as dogs. my notebook was open at yesterday's page, where i had written three lines and then stopped, not because the words ran out but because they started to argue with each other. outside, someone dragged a crate across the stones. the sound carried cleanly over the water, and for a moment i envied anyone whose work made so honest a noise.

mother writes every sunday, on paper thin as breath. her hand leans the way the fields lean after wind. this week she asked whether the ferry still runs in november, and whether i am eating properly, and whether the roof has stopped leaking above the stairs. i have not answered yet. the answers are all yes or nearly yes, and i keep rewriting them to sound less like a report. the truth is smaller: the roof leaks in one corner, the ferry runs, i eat soup standing up. plain sentences, she would say. plain sentences are the whole of it.

the garden behind the house is mostly intentions. rows of string where beans should climb, a hoe standing in the soil like a question. i did pull the weeds along the south wall, and something green survived the winter there — thyme, i think, or a weed impersonating thyme. the neighbour's cat considers the plot his own and supervises from the fence with the air of a landlord. i talk to him while i work. he does not answer, which people here respect as a complete position.

by evening the light goes the colour of weak tea and the harbour lamps come on one by one, reflected twice, once in the water and once in the windows. i finally wrote the three sentences the page had been waiting for. they are not good, exactly, but they are honest, and they stand in a row without apologising. short is fine. the page does not need me to be brilliant; it needs me to be there, with the kettle off the boil and the mist doing its slow arithmetic over the water outside. tomorrow frost again, probably. tomorrow, plainly: yes, nearly yes. soup, standing up.`;

export const SAMPLE_SESSION = `monday began with frost on the inside of the window, which felt like a small betrayal by the weather. the kettle took its time, the way it does when the house is cold all the way through, and i stood in the kitchen watching my breath fog the glass over the sink. outside, the harbour was a white field with boats stuck in it at angles. somebody had written yesterday's date in the frost on the far window with a fingertip, and left it there, wandering away down the shore path with a dog that stopped at every smell. i did not wipe it off. the day had already said what it wanted to say, and it seemed rude to erase the evidence before breakfast.

the notebook is black, cloth-bound, already swelling at the spine. i write in it the way other people mend nets: a little every day, whether or not there is anything to catch. this morning i wrote about the leak above the stairs, which has reached the stage of dripping into a bucket with commentary. plink, said the bucket, every eleven seconds. i timed it. then i wrote the letter to mother in my head, the plain version, and found that the plain version was mostly true, which had not felt like an available option. yes, the ferry runs. yes, nearly yes, the roof. soup, standing up, still hot, still good.

by nine the mist had reconsidered and the water came back all at once, hammered silver. the ferry made its first crossing with a wake like a ploughed field healing behind it. i walked down to the pier because the stones were clear of ice for once, and the gulls were arguing over a crab shell with the seriousness of parliament. an old man i half know was mending a net with his hands moving like they were remembering something pleasant. he asked if the frost had reached my windows. i said it had written on them. he nodded as if that settled something. "it writes on mine too," he said. "says the same thing every year. stay in."

the afternoon went to the south wall, where the weeds had formed a small republic. i pulled them one by one and found, underneath, the thyme holding its ground like a tenant who has stopped paying rent and cannot be moved. a cat — the landlord cat from next door — supervised from the fence, tail curled around his feet, entirely unimpressed by horticulture. i talked to him about the letter. he considered the plain version, I could tell, and approved it with a slow blink. somewhere above the wall a skylark was doing its one trick at full volume, all the way up into the white. the garden is mostly intentions, but the intentions smell of thyme, which counts for something.

tuesday the wind came round to the northeast and brought the smell of other people's fires. mother’s letter arrived, thin paper, hand leaning with the weather. she asked after the roof, after the ferry, after whether i am eating properly, in that order, which tells you the order of her worries. i read it twice at the kitchen table with the bucket keeping time. the answers, honestly set out, look like this: the leak is one corner and one bucket. the ferry runs until november and then the brave people cross by boat anyway. i eat soup standing up because sitting down to eat alone feels like a ceremony for a life i am not living. she will forgive the standing. she forgives most things that are warm.

in the middle of the week the light changed its mind about winter. it came in level and gold off the water at four o’clock and stayed on the harbour wall until the lamps took over. i had been writing since lunch without noticing, three pages of the notebook gone, the bucket argumentative, the kettle twice boiled and twice forgotten. what came out was not the letter. it was a description of the old man mending his net and the frost writing stay in, and the cat approving a plain sentence with a blink. perhaps that is the letter, underneath the letter. perhaps everything i write to her is really about whether anyone stays in, and whether staying in can be a good thing.

wednesday the shopkeeper closed at noon for reasons nobody asked about, and the whole village pretended this was normal. i bought milk and stamps and was given, as change, a button and a mint. the button was probably mine to begin with; it came off my coat in march and has been travelling ever since. i put it in my pocket like a coin from a country i used to live in. the afternoon went to mending the leak properly, which means a ladder, a pot of tar that smells like a roadworks apology, and the neighbour holding the ladder with the gravity of a man holding up a church. from the roof the harbour lay out whole, every boat accounted for, the ferry making its brave noon crossing. for one minute the island was exactly the size of the view from up there: everything visible, nothing lost. then the tar was on my hands, and down i came, and the bucket resumed its commentary. plink. plink. the plain version, again.

thursday the ferry did not run. the harbourmaster’s notice was pinned to the board in a plastic sleeve, very official, very damp. so the island did its other thing: people carried things for each other, borrowed sugar and batteries and one memorable accordion, and the shop stayed open past its hours because nobody could leave anyway. i lent the neighbour my good scissors and got back a jar of pickled beetroot and the entire story of her sister’s wedding in 1974. the story had a beginning, a middle, and an ending, which is more than my notebook managed all week. i wrote it down anyway, beetroot-stained, in the margins. short is fine. a story at short length is still a story.

friday the wind dropped and the water went flat as a held breath. i walked the tide line at low water, past the glove and the newspaper gone soft that the sea keeps offering back. the sentence the water said twice — stay — was still in my pocket from monday, if you can say such a thing. i wrote it at the top of a fresh page and then, underneath, the things that follow from it: soup, standing up. thyme, still holding. a bucket, keeping time. a cat, unimpressed. the leak, one corner. the ferry, running. yes, nearly yes, all of it. plain sentences. the whole of it.

saturday i finally wrote the letter. not the plain version exactly, but the plain version with the corners left on. dear mother, the roof leaks in one corner and i have given the bucket a name. the ferry runs, and i eat soup standing up because the table is covered in notebooks and nets. the garden is mostly intentions, but the thyme is real. the frost writes stay in on my windows and i have stopped wiping it off. i did not cross anything out. i sealed it with the plain wax seal of the post office and walked it down to the box myself, past the old man, past the skylark, past the wall where the republic of weeds has been quietly deposed.

saturday night the wind went round and practised its arguments on the chimney. i lay awake listening to the bucket win every round. by five the practising had exhausted itself and the house settled into that held-breath quiet houses have before weather. i got up and wrote the first honest page of the notebook, the one i have been circling since monday: dear mother is not in it, and stay in is not in it, and neither is the sea. it is about a button in a pocket and a cat on a fence and tar on my hands, and it is the truest page i own. i read it back standing up, soup-cold mug in hand, and did not cross anything out. short is fine. true is better.

sunday the mist came back and did its arithmetic over the water, and the notebook opened itself to today’s page. monday’s frost sentence, stay, is still at the top. under it now there is a week: a letter answered, a ferry weatherbound, a jar of beetroot, a bucket promoted to a member of the household. none of it is finished and all of it is written down, which is the same condition as held. the kettle is on. the window will white over by morning. i will stand here with hands around the mug, watching for nothing in particular, and the page will wait, patient as dogs at the pier, until i write the next plain small thing.`;

const SAMPLES: Array<{ id: string; label: string; text: string; at: Date; timer: string }> = [
  { id: "poem60", label: "poem, 60 words", text: SAMPLE_POEM, at: new Date(2026, 11, 13, 8, 12), timer: "1:04" },
  { id: "page400", label: "page, 400 words", text: SAMPLE_PAGE, at: new Date(2026, 11, 13, 9, 30), timer: "4:12" },
  { id: "session1500", label: "session, 1,500 words", text: SAMPLE_SESSION, at: new Date(2026, 11, 13, 17, 45), timer: "21:37" },
];

const FORMATS: PlateFormatId[] = ["feed", "story", "print"];

/** A plausible grown garden for the old export: the typing rules, seeded. */
function samplePlants(text: string): Plant[] {
  const rand = mulberry32(20261213);
  const plants: Plant[] = starterPlants(0).map((plant) => ({ ...plant, bornAt: 0, openedAt: 0 }));
  const tokens = text.split(/\s+/u).filter((token) => token !== "");
  let wordIndex = 0;
  tokens.forEach((token, i) => {
    const line = Math.floor(i / 9);
    const clean = token.replace(/[^\p{L}\p{N}]/gu, "");
    const spec = plantForWord(clean.length, rand);
    const punctMatch = /([.!?,;:]|[…—?])$/.exec(token);
    const punctSpec =
      punctMatch !== null && punctMatch[1] !== undefined ? plantForPunct(punctMatch[1], rand) : null;
    const chosen = punctSpec ?? spec;
    if (chosen !== null && wordIndex % 3 === 0) {
      plants.push({
        id: `sample-${i}`,
        kind: chosen.kind,
        side: rand() < 0.5 ? "left" : "right",
        line,
        frac: rand(),
        fracX: 0.2 + rand() * 0.6,
        tier: chosen.tier,
        seed: seedFromString(`${token}#${i}`),
        accent: chosen.accent,
        bornAt: 0,
        openedAt: chosen.kind === "bud" ? 0 : null,
        word: token,
      });
    }
    wordIndex += 1;
    if (token.endsWith(".")) {
      const nl = plantForNewline(rand() < 0.4, rand);
      plants.push({
        id: `sample-nl-${i}`,
        kind: nl.kind,
        side: rand() < 0.5 ? "left" : "right",
        line,
        frac: rand(),
        fracX: 0.2 + rand() * 0.6,
        tier: nl.tier,
        seed: seedFromString(`nl#${i}`),
        accent: false,
        bornAt: 0,
        openedAt: nl.kind === "bud" ? 0 : null,
        word: token,
      });
    }
  });
  return plants.slice(0, 220);
}

declare global {
  interface Window {
    __plateTimings?: Record<string, number>;
  }
}

export function PostcardSpecimens() {
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    let cancelled = false;
    const draw = async () => {
      await document.fonts.ready;
      if (cancelled) return;
      const { serifFamily, monoFamily } = readGardenFonts();
      const params = new URLSearchParams(window.location.search);
      const screenPalette = params.get("palette") === "screen";
      const timings: Record<string, number> = {};
      for (const sample of SAMPLES) {
        for (const format of FORMATS) {
          const host = root.querySelector<HTMLDivElement>(`[data-host="${sample.id}-${format}"]`);
          if (host === null) continue;
          host.textContent = "";
          const started = performance.now();
          const canvases = renderPlateCanvases({
            text: sample.text,
            format,
            palette: (screenPalette ? { ...readGardenPalette(), inkFaint: readGardenPalette().ink } : readPlatePalette()) as PlatePalette,
            serifFamily,
            monoFamily,
            at: sample.at,
            timerLabel: sample.timer,
          });
          timings[`${sample.id}-${format}`] = Math.round(performance.now() - started);
          canvases.forEach((canvas, i) => {
            canvas.dataset.sample = `${sample.id}-${format}-${i + 1}of${canvases.length}`;
            canvas.style.width = "100%";
            canvas.style.height = "auto";
            canvas.setAttribute("role", "img");
            canvas.setAttribute("aria-label", `${sample.label}, plate ${i + 1} of ${canvases.length}, ${format}`);
            host.appendChild(canvas);
          });
        }
        const currentHost = root.querySelector<HTMLDivElement>(`[data-host="${sample.id}-current"]`);
        if (currentHost !== null) {
          currentHost.textContent = "";
          const started = performance.now();
          const canvas = renderGardenCanvas({
            text: sample.text,
            plants: samplePlants(sample.text),
            palette: readGardenPalette(),
            serifFamily,
            monoFamily,
            at: sample.at,
            wordCount: sample.text.trim().split(/\s+/u).length,
            timerLabel: sample.timer,
          });
          timings[`${sample.id}-current`] = Math.round(performance.now() - started);
          canvas.dataset.sample = `${sample.id}-current`;
          canvas.style.width = "100%";
          canvas.style.height = "auto";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${sample.label}, previous export`);
          currentHost.appendChild(canvas);
        }
      }
      window.__plateTimings = timings;
    };
    void draw();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div ref={rootRef} className="relative left-1/2 flex w-screen max-w-6xl -translate-x-1/2 flex-col gap-12 px-3 sm:px-6">
      <div className="flex flex-col gap-3">
        <Text as="h1" variant="title">
          botanical plates.
        </Text>
        <p className="font-serif text-piece italic text-ink-soft">
          the same three writings as plates, and the export they replace.
        </p>
      </div>
      {SAMPLES.map((sample) => (
        <section key={sample.id} aria-label={sample.label} className="flex flex-col gap-8">
          <Text as="h2" variant="meta" className="text-ink-faint">
            {sample.label}.
          </Text>
          {FORMATS.map((format) => (
            <figure key={format} className="flex flex-col gap-2">
              <div data-host={`${sample.id}-${format}`} className="rounded-xs border border-rule bg-paper-raised p-3 shadow-sheet" />
              <figcaption className="font-mono text-meta text-ink-faint">
                plate {format} {PLATE_FORMATS[format].w}x{PLATE_FORMATS[format].h}.
              </figcaption>
            </figure>
          ))}
          <figure className="flex flex-col gap-2">
            <div data-host={`${sample.id}-current`} className="rounded-xs border border-rule bg-paper-raised p-3 shadow-sheet" />
            <figcaption className="font-mono text-meta text-ink-faint">previous export, for comparison.</figcaption>
          </figure>
        </section>
      ))}
    </div>
  );
}
