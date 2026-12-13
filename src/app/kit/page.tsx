"use client";

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import Link from "next/link";
import { Bookmark, Check, ChevronDown, Plus, X } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHandle,
  DrawerTitle,
  DrawerTrigger,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  IconButton,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  SOUND_CHOICE_LABELS,
  SOUND_EVENTS,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  Separator,
  Sheet,
  SoundProvider,
  SoundBellIcon,
  SoundChimeIcon,
  SoundFurinIcon,
  SoundSpeakerIcon,
  SoundToggle,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
  Text,
  Textarea,
  ThreadDiagram,
  Toaster,
  Toggle,
  ToggleGroup,
  ToggleIcon,
  Tooltip,
  TooltipArrow,
  TooltipContent,
  TooltipTrigger,
  Glyph,
  inlineLinkClassName,
  navActionClassName,
  navLinkClassName,
  renderBrushOffline,
  renderSoundOffline,
  useSound,
  useToast,
  type DiagramStrand,
  type SoundName,
  type SoundPlayOptions,
  type SoundSetting,
  type ThreadIndex,
} from "@/ui";

const pieceSample =
  "The ferry was late again, so we walked the harbour wall and watched the gulls settle on the posts, one by one, as if the day had finally told them where to land.";
const titleSample = "Notes from the last train north";
const displaySample = "The tide was already turning";
const stitchSample =
  "She kept the letter in her apron pocket all winter, folded down to the size of a postage stamp, and read it only when the house was quiet.";

/* Thread diagram demos (strands round, ST1): the maximal three-strand thread
   (splits at different depths, the long strand knotted) and a two-strand
   thread, as plain strand models — the reading page builds the same shape
   from a thread via diagramStrandsFromThread. */
const loomDemoHands = new Map([
  ["milo", 1],
  ["sabel", 2],
  ["ina", 3],
  ["wren", 4],
  ["joost", 5],
  ["marrow", 6],
  ["ana", 1],
  ["otto", 3],
  ["henry", 4],
]);
const loomDemoStrands: DiagramStrand[] = [
  {
    endStitchId: "loom-h",
    knotted: true,
    stitches: [
      { id: "loom-a", hand: "milo", parentStitchId: null, text: "When my grandmother died, the loom stayed standing in the shed." },
      { id: "loom-b", hand: "sabel", parentStitchId: "loom-a", text: "We were going to strip it for firewood by Friday. She would have approved." },
      { id: "loom-c", hand: "ina", parentStitchId: "loom-b", text: "So we left it strung and sat with tea in that thread-smelling dark." },
      { id: "loom-d", hand: "wren", parentStitchId: "loom-c", text: "I chose the waiting. I came back each evening and wove one row." },
      { id: "loom-e", hand: "joost", parentStitchId: "loom-d", text: "I unmade it instead. Row by row, the cloth gone back to thread." },
      { id: "loom-f", hand: "marrow", parentStitchId: "loom-e", text: "By the third evening the shed floor was soft with cut ends." },
      { id: "loom-g", hand: "ana", parentStitchId: "loom-f", text: "Autumn came with the warp still up, shining in the door light." },
      {
        id: "loom-h",
        hand: "sabel",
        parentStitchId: "loom-g",
        text: "In spring i wove the last row and tied it off with her knot, the one that looks unfinished on purpose.",
      },
    ],
  },
  {
    endStitchId: "loom-l",
    knotted: false,
    stitches: [
      { id: "loom-a", hand: "milo", parentStitchId: null, text: "When my grandmother died, the loom stayed standing in the shed." },
      { id: "loom-b", hand: "sabel", parentStitchId: "loom-a", text: "We were going to strip it for firewood by Friday. She would have approved." },
      { id: "loom-c", hand: "ina", parentStitchId: "loom-b", text: "So we left it strung and sat with tea in that thread-smelling dark." },
      { id: "loom-i", hand: "otto", parentStitchId: "loom-c", text: "I took the third way, which is only the second way slower." },
      { id: "loom-j", hand: "henry", parentStitchId: "loom-i", text: "The entries are plain. Morning, shed, threads white. Evening, shed, threads grey." },
      {
        id: "loom-l",
        hand: "otto",
        parentStitchId: "loom-j",
        text: "Winter closed the shed door on its own, gently, twice. The notebook says the threads held.",
      },
    ],
  },
  {
    endStitchId: "loom-m",
    knotted: false,
    stitches: [
      { id: "loom-a", hand: "milo", parentStitchId: null, text: "When my grandmother died, the loom stayed standing in the shed." },
      { id: "loom-b", hand: "sabel", parentStitchId: "loom-a", text: "We were going to strip it for firewood by Friday. She would have approved." },
      { id: "loom-c", hand: "ina", parentStitchId: "loom-b", text: "So we left it strung and sat with tea in that thread-smelling dark." },
      { id: "loom-i", hand: "otto", parentStitchId: "loom-c", text: "I took the third way, which is only the second way slower." },
      { id: "loom-j", hand: "henry", parentStitchId: "loom-i", text: "The entries are plain. Morning, shed, threads white. Evening, shed, threads grey." },
      {
        id: "loom-m",
        hand: "ana",
        parentStitchId: "loom-j",
        text: "By thaw the splices had taken the strain and the warp sang when the wind came through.",
      },
    ],
  },
];
const letterDemoHands = new Map([
  ["milo", 1],
  ["sabel", 2],
  ["ina", 3],
  ["wren", 4],
  ["joost", 5],
]);
const letterDemoStrands: DiagramStrand[] = [
  {
    endStitchId: "letter-4",
    knotted: false,
    stitches: [
      { id: "letter-1", hand: "milo", parentStitchId: null, text: "The letter box on Mill Lane has stood since before the mill closed." },
      { id: "letter-2", hand: "sabel", parentStitchId: "letter-1", text: "This morning there was a letter inside it anyway, no stamp, no name." },
      { id: "letter-3", hand: "ina", parentStitchId: "letter-2", text: "It said the lane could keep what it was given. Not the fields." },
      { id: "letter-4", hand: "wren", parentStitchId: "letter-3", text: "So we began leaving ours, one a week, folded small, for neighbours." },
    ],
  },
  {
    endStitchId: "letter-5",
    knotted: false,
    stitches: [
      { id: "letter-1", hand: "milo", parentStitchId: null, text: "The letter box on Mill Lane has stood since before the mill closed." },
      { id: "letter-2", hand: "sabel", parentStitchId: "letter-1", text: "This morning there was a letter inside it anyway, no stamp, no name." },
      { id: "letter-3", hand: "ina", parentStitchId: "letter-2", text: "It said the lane could keep what it was given. Not the fields." },
      { id: "letter-5", hand: "joost", parentStitchId: "letter-3", text: "No. Mine stays unsent. Some letters do their work in the drawer." },
    ],
  },
];

/* The fold, as the thread page will drive it: pick an ending, the path
   lights, then the diagram folds to the strip; tap the strip to unfold. */
function DiagramDemo({
  strands,
  handsMap,
  startsFolded,
  autoFold,
}: {
  strands: readonly DiagramStrand[];
  handsMap: ReadonlyMap<string, number>;
  startsFolded: boolean;
  autoFold: boolean;
}) {
  const firstEnd = strands[0]?.endStitchId ?? null;
  const [endId, setEndId] = useState<string | null>(startsFolded ? firstEnd : null);
  const [folded, setFolded] = useState(startsFolded);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);
  const pick = (id: string) => {
    setEndId(id);
    if (autoFold) {
      timer.current = window.setTimeout(() => setFolded(true), 1100);
    }
  };
  if (folded) {
    return (
      <ThreadDiagram strands={strands} hands={handsMap} activeEndId={endId} onPick={pick} variant="strip" onUnfold={() => setFolded(false)} />
    );
  }
  return <ThreadDiagram strands={strands} hands={handsMap} activeEndId={endId} onPick={pick} />;
}

const colourTokens = [
  "bg-paper",
  "bg-paper-raised",
  "bg-paper-sunken",
  "bg-ink",
  "bg-ink-soft",
  "bg-ink-faint",
  "bg-ink-ghost",
  "bg-rule",
  "bg-rule-strong",
  "bg-seal",
  "bg-seal-ink",
  "bg-danger",
  "bg-scrim",
  "bg-transparent",
  "bg-thread-1",
  "bg-thread-2",
  "bg-thread-3",
  "bg-thread-4",
  "bg-thread-5",
  "bg-thread-6",
];

const threads = [
  { n: 1, name: "indigo" },
  { n: 2, name: "madder" },
  { n: 3, name: "moss" },
  { n: 4, name: "ochre" },
  { n: 5, name: "plum" },
  { n: 6, name: "storm teal" },
];

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Text as="h2" variant="title">
          {title}
        </Text>
        <Text variant="meta">{note}</Text>
      </div>
      {children}
    </section>
  );
}

function Swatch({ token }: { token: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className={`${token} h-14 w-full rounded-xs border border-rule`} />
      <Text variant="meta" className="truncate">
        {token.replace("bg-", "")}
      </Text>
    </div>
  );
}

export default function KitPage() {
  return (
    <Toaster>
      <SoundProvider>
        <Kit />
      </SoundProvider>
    </Toaster>
  );
}

type SoundWindow = Window & {
  __stRenderSound?: (name: string, thread?: number) => Promise<AudioBuffer>;
  __stRenderBrush?: () => Promise<AudioBuffer>;
  __stSoundEvents?: string[];
};

/* The brush demo sweep: slow drag, fast hiss back to slow, ink drying on the way. */
const BRUSH_DEMO_MS = 3000;
const BRUSH_DEMO_RENDER_S = 3.6;
function brushDemoSpeed(phase: number): number {
  return 40 + 290 * (0.5 - 0.5 * Math.cos(phase * Math.PI * 2));
}
function brushDemoKeyframes() {
  const frames: { t: number; speed: number; pressure: number; load: number }[] = [];
  for (let t = 0; t <= 3.0001; t += 0.25) {
    const phase = t / 3;
    frames.push({ t, speed: brushDemoSpeed(phase), pressure: 0.65, load: 1 - 0.6 * phase });
  }
  return frames;
}

/*
 * Wave 2 (W1) header sound-control prototypes: three ways to invite the
 * first sound choice from the header bar. Each opens the same three-choice
 * menu as the header SoundToggle. The sway hint shows while sound is off
 * here so the motion can be judged; the header hints once, before any
 * choice has been made. Captures: shots/kit-sound-variants-*.
 */
const VARIANT_LABELS_STATE: Record<SoundSetting, string> = {
  off: "sound off.",
  sounds: "sound.",
  music: "music.",
};
const VARIANT_LABELS_INVITE: Record<SoundSetting, string> = {
  off: "music.",
  sounds: "sound.",
  music: "music.",
};

function SoundVariantMenu({ trigger }: { trigger: ReactElement }) {
  const { play, setting, setSetting } = useSound();
  const choose = (next: SoundSetting) => {
    if (next === setting) {
      return;
    }
    if (next === "off") {
      play("sound.off");
      setSetting("off");
    } else {
      setSetting(next);
      play("sound.on");
    }
  };
  return (
    <Menu>
      <MenuTrigger render={trigger} />
      <MenuContent align="start" sideOffset={8} aria-label="sound">
        <MenuRadioGroup value={setting} onValueChange={(next) => choose(next as SoundSetting)}>
          {(["off", "sounds", "music"] as SoundSetting[]).map((choice) => (
            <MenuRadioItem key={choice} value={choice}>
              <MenuItemIndicator>
                <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </MenuItemIndicator>
              {SOUND_CHOICE_LABELS[choice]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function SoundVariants() {
  const { setting } = useSound();
  const off = setting === "off";
  const hintClass = off ? "inline-flex origin-top animate-sound-hint" : "inline-flex";
  const ariaLabel = `sound: ${SOUND_CHOICE_LABELS[setting]}`;
  const icon = (hint: string) => (
    <span className={hint}>
      <SoundBellIcon muted={off} music={setting === "music"} aria-hidden="true" />
    </span>
  );
  return (
    <div className="flex flex-col gap-3">
      <Text variant="micro">header sound control variants (wave 2)</Text>
      <div className="flex flex-wrap items-end gap-6">
        <div className="flex flex-col items-start gap-1">
          <SoundVariantMenu
            trigger={
              <Button variant="quiet" className="min-h-11 gap-1.5 px-2" aria-label={ariaLabel}>
                {icon(hintClass)}
                <span className="hidden sm:inline" aria-hidden="true">
                  {VARIANT_LABELS_STATE[setting]}
                </span>
              </Button>
            }
          />
          <Text variant="meta">a. labelled chime — quiet, label names the state.</Text>
        </div>
        <div className="flex flex-col items-start gap-1">
          <SoundVariantMenu
            trigger={
              <Button variant="secondary" className="min-h-11 gap-1.5 px-3" aria-label={ariaLabel}>
                {icon(hintClass)}
                <span aria-hidden="true">{VARIANT_LABELS_INVITE[setting]}</span>
              </Button>
            }
          />
          <Text variant="meta">b. inviting pill — bordered, off invites music.</Text>
        </div>
        <div className="flex flex-col items-start gap-1">
          <SoundVariantMenu
            trigger={
              <IconButton variant="quiet" className="size-11" aria-label={ariaLabel}>
                {icon(hintClass)}
              </IconButton>
            }
          />
          <Text variant="meta">c. icon only — today&apos;s look, hint added.</Text>
        </div>
      </div>
      <Text variant="meta">
        The sway plays while sound is off, so it can be judged here; in the header it plays once, before any
        choice. Below sm the labelled chime sheds its label and matches the icon.
      </Text>
    </div>
  );
}

function SoundSection() {
  const { play, startVoice, setting, setSetting } = useSound();
  const timers = useRef<number[]>([]);
  const brushDemoRef = useRef<{ stop: () => void; interval: number } | null>(null);
  const [brushDemoOn, setBrushDemoOn] = useState(false);

  const stopBrushDemo = () => {
    const demo = brushDemoRef.current;
    if (demo) {
      window.clearInterval(demo.interval);
      demo.stop();
      brushDemoRef.current = null;
    }
    setBrushDemoOn(false);
  };

  /* scripts/sound-check.mjs drives offline renders through this hook. */
  useEffect(() => {
    const w = window as SoundWindow;
    w.__stSoundEvents = [...SOUND_EVENTS];
    w.__stRenderSound = (name, thread) =>
      renderSoundOffline(name as SoundName, { thread: thread as ThreadIndex | undefined, force: true });
    w.__stRenderBrush = () => renderBrushOffline(brushDemoKeyframes(), BRUSH_DEMO_RENDER_S);
    return () => {
      delete w.__stRenderSound;
      delete w.__stRenderBrush;
      delete w.__stSoundEvents;
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
      const demo = brushDemoRef.current;
      if (demo) {
        window.clearInterval(demo.interval);
        demo.stop();
        brushDemoRef.current = null;
      }
    };
  }, []);

  const toggleBrushDemo = () => {
    if (brushDemoRef.current) {
      stopBrushDemo();
      return;
    }
    if (setting === "off") {
      setSetting("sounds");
    }
    const voice = startVoice("hand.brush");
    if (!voice) {
      return;
    }
    const startedAt = performance.now();
    const interval = window.setInterval(() => {
      const phase = (performance.now() - startedAt) / BRUSH_DEMO_MS;
      if (phase >= 1) {
        stopBrushDemo();
        return;
      }
      voice.update({ speed: brushDemoSpeed(phase), pressure: 0.65, load: 1 - 0.6 * phase });
    }, 50);
    brushDemoRef.current = { stop: () => voice.stop(), interval };
    setBrushDemoOn(true);
  };

  const audition = (name: SoundName, opts?: SoundPlayOptions) => {
    if (setting === "off") {
      setSetting("sounds");
    }
    play(name, { ...opts, force: true });
  };

  const playMelody = () => {
    if (setting === "off") {
      setSetting("sounds");
    }
    ([1, 2, 3, 4, 5, 6] as ThreadIndex[]).forEach((thread, i) => {
      const id = window.setTimeout(() => play("knot.hover", { thread, force: true }), i * 240);
      timers.current.push(id);
    });
  };

  const musicOn = setting === "music";
  const status =
    setting === "off" ? "sound off" : setting === "sounds" ? "sounds on, music off" : "sounds and music on";
  const gridEvents = SOUND_EVENTS.filter((name) => name !== "knot.hover");

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <SoundToggle />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            if (musicOn) {
              setSetting("sounds");
            } else {
              setSetting("music");
              play("sound.on", { force: true });
            }
          }}
        >
          {musicOn ? "turn music off" : "turn music on"}
        </Button>
        <Text variant="meta">{status}</Text>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex items-center gap-2">
          <SoundBellIcon muted className="size-4" aria-hidden="true" />
          <Text variant="meta">no sound.</Text>
        </span>
        <span className="flex items-center gap-2">
          <SoundBellIcon className="size-4" aria-hidden="true" />
          <Text variant="meta">sound effects.</Text>
        </span>
        <span className="flex items-center gap-2">
          <SoundBellIcon music className="size-4" aria-hidden="true" />
          <Text variant="meta">sound and music.</Text>
        </span>
        <Text variant="meta">the bell, in its three states. the toggle beside it opens the menu.</Text>
      </div>
      {/* R6 candidates, kept as the record of the choice: b speaker won. */}
      <div className="flex flex-col gap-2">
        <Text variant="micro">sound icon candidates (r6)</Text>
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-2">
            <SoundChimeIcon muted className="size-4" aria-hidden="true" />
            <SoundChimeIcon className="size-4" aria-hidden="true" />
            <SoundChimeIcon music className="size-4" aria-hidden="true" />
            <Text variant="meta">a chime one tube</Text>
          </span>
          <span className="flex items-center gap-2">
            <SoundSpeakerIcon muted className="size-4" aria-hidden="true" />
            <SoundSpeakerIcon className="size-4" aria-hidden="true" />
            <SoundSpeakerIcon music className="size-4" aria-hidden="true" />
            <Text variant="meta">b speaker (chosen)</Text>
          </span>
          <span className="flex items-center gap-2">
            <SoundFurinIcon muted className="size-4" aria-hidden="true" />
            <SoundFurinIcon className="size-4" aria-hidden="true" />
            <SoundFurinIcon music className="size-4" aria-hidden="true" />
            <Text variant="meta">c furin strip</Text>
          </span>
        </div>
      </div>

      <SoundVariants />

      <div className="flex flex-col gap-2">
        <Text variant="micro">knot.hover by thread</Text>
        <div className="flex flex-wrap gap-2">
          {([1, 2, 3, 4, 5, 6] as ThreadIndex[]).map((thread) => (
            <Button key={thread} variant="secondary" size="sm" onClick={() => audition("knot.hover", { thread })}>
              thread {thread}
            </Button>
          ))}
          <Button variant="primary" size="sm" onClick={playMelody}>
            seam melody
          </Button>
        </div>
        <Text variant="meta">
          Threads 1 to 6 in D Dorian: D4 F4 A4 C5 E5 G5. The seam melody runs a cursor down all six.
        </Text>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {gridEvents.map((name) => (
          <Button key={name} variant="secondary" size="sm" onClick={() => audition(name)}>
            {name}
          </Button>
        ))}
      </div>
      <Text variant="meta">
        Every event in the SOUND.md map. Buttons audition at once; rendered WAVs sit in docs/shots/sounds.
      </Text>

      <div className="flex flex-col gap-2">
        <Text variant="micro">hand.brush voice</Text>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={brushDemoOn ? "secondary" : "primary"} size="sm" onClick={toggleBrushDemo}>
            {brushDemoOn ? "stop brush demo" : "brush demo"}
          </Button>
        </div>
        <Text variant="meta">
          A wet brush on dry paper, drawn live: speed sweeps slow to fast and back over three seconds while the
          ink load falls. hand.dip, hand.pool and hand.lift sit in the grid above.
        </Text>
      </div>
    </div>
  );
}

function Kit() {
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [menuNote, setMenuNote] = useState("nothing chosen yet.");
  const wordCount = draft.trim() === "" ? 0 : draft.trim().split(/\s+/).length;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-12 px-6 py-16">
      <Link
        href="/"
        className={navLinkClassName("inline-flex min-h-11 items-center font-mono text-meta")}
      >
        ← all threads
      </Link>
      <header className="flex flex-col gap-3">
        <Text variant="micro">Design system</Text>
        <Text as="h1" variant="display">
          Washi and sumi
        </Text>
        <Text variant="ui" className="max-w-column text-ink-soft">
          The living reference for Stitched Thoughts. Every control here is a themed wrapper over the UI SDK, set
          only in the tokens from src/styles/tokens.css.
        </Text>
      </header>

      <Separator />

      <Section title="Type" note="Serif for the writing itself, mono for everything else.">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <Text variant="micro">display · serif</Text>
            <Text as="h2" variant="display" balance>
              {displaySample}
            </Text>
          </div>
          <div className="flex flex-col gap-1">
            <Text variant="micro">title · serif</Text>
            <Text as="h3" variant="title">
              {titleSample}
            </Text>
          </div>
          <div className="flex flex-col gap-1">
            <Text variant="micro">piece · serif</Text>
            <Text variant="piece" className="max-w-column">
              {pieceSample}
            </Text>
          </div>
          <div className="flex flex-col gap-1">
            <Text variant="micro">ui · mono</Text>
            <Text variant="ui">87 words left today</Text>
          </div>
          <div className="flex flex-col gap-1">
            <Text variant="micro">meta · mono</Text>
            <Text variant="meta">stitch 3 of 7 · 42 words · 2h</Text>
          </div>
          <div className="flex flex-col gap-1">
            <Text variant="micro">micro · mono uppercase</Text>
            <Text variant="micro">Open threads</Text>
          </div>
        </div>
      </Section>

      <Separator />

      <Section title="Colour tokens" note="Only token utilities. Paper, ink, the seal, danger, and the six threads.">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-7">
          {colourTokens.map((token) => (
            <Swatch key={token} token={token} />
          ))}
        </div>
      </Section>

      <Separator />

      <Section title="Threads" note="One dye per hand in a piece, set with data-thread. Colour is never the only signal.">
        <div className="flex flex-col gap-3">
          {threads.map((thread) => (
            <div key={thread.n} data-thread={String(thread.n)} className="flex items-center gap-4">
              <span className="size-2.5 shrink-0 rounded-full bg-thread" />
              <Text variant="meta" className="w-24 shrink-0 text-thread">
                {thread.name}
              </Text>
              <span className="h-8 flex-1 rounded-xs bg-thread/10" />
              <Text variant="meta" className="shrink-0">
                thread {thread.n}
              </Text>
            </div>
          ))}
        </div>
      </Section>

      <Separator />

      <Section title="Buttons" note="The underline system (btn-redo): primary fills, secondary outlines. quiet is the ink text action with a fine rule at rest; danger is the same frame in the danger colour. plain is chrome (meters, account). Inline prose links keep the fine rule; meta links stay unruled until hover or focus. Colour never decorates: ink acts, ink-soft is meta, danger destroys, seal never appears on a control.">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary">add a stitch</Button>
            <Button variant="secondary">keep</Button>
            <Button variant="quiet">read the whole thread.</Button>
            <Button variant="quiet">close</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled>
              knotted
            </Button>
            <Button variant="secondary" disabled>
              keep
            </Button>
            <Button variant="quiet" disabled>
              read the whole thread.
            </Button>
            <Button variant="quiet" disabled>
              close
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="sm">
              add a stitch
            </Button>
            <Button variant="secondary" size="sm">
              keep
            </Button>
            <Button variant="quiet" size="sm">
              copy link
            </Button>
            <Button variant="quiet" size="sm">
              more.
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm">
              share this thread.
            </Button>
            <Button variant="danger" size="sm">
              clear for certain.
            </Button>
            <Button variant="plain" size="sm">
              plain chrome
            </Button>
            <Button variant="quiet" size="sm">
              copy as text
            </Button>
            <Button variant="quiet" size="sm">
              undo stroke
            </Button>
            <Button variant="quiet" size="sm">
              continue it.
            </Button>
          </div>
          <Text variant="meta">
            a prose link sits <Link href="/kit" className={inlineLinkClassName()}>inside a sentence</Link> and keeps its
            underline. standalone text actions carry the same fine rule with no glyph; meta links stay
            muted and unruled until hover or focus. every standalone action is 44px tall on touch. the
            thread-end share above is the plain secondary outline button.
          </Text>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <Link href="/kit" className={navActionClassName()}>
              <Glyph name="arrow-left" />
              back to all threads
            </Link>
            <Link href="/kit" className={navActionClassName()}>
              read all 42 stitches.
            </Link>
            <Link href="/kit" className={navLinkClassName("font-mono text-meta")}>
              a meta tag
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <IconButton variant="primary" aria-label="add a stitch">
              <Plus className="size-4" aria-hidden="true" />
            </IconButton>
            <IconButton variant="secondary" aria-label="keep this thread">
              <Bookmark className="size-4" aria-hidden="true" />
            </IconButton>
            <IconButton variant="quiet" size="sm" aria-label="close">
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>
          <Text variant="meta">IconButtons stroke their glyphs at 1.5 by default; controls reach 44px on touch.</Text>
        </div>
      </Section>

      <Separator />

      <Section title="Tabs" note="Mono labels, no pills. The selected tab takes the ink underline.">
        <Tabs defaultValue="open">
          <TabsList aria-label="Threads">
            <TabsTab value="open">Open</TabsTab>
            <TabsTab value="knotted">Knotted</TabsTab>
            <TabsTab value="following">Following</TabsTab>
            <TabsIndicator />
          </TabsList>
          <TabsPanel value="open">
            <Text variant="piece" className="max-w-column">
              {stitchSample}
            </Text>
            <Text variant="meta" className="mt-2">
              3 stitches · 96 words
            </Text>
          </TabsPanel>
          <TabsPanel value="knotted">
            <Text variant="piece" className="max-w-column">
              The last stitch ends mid-sentence, on purpose, and the thread rests there.
            </Text>
            <Text variant="meta" className="mt-2">
              Knotted. 7 hands.
            </Text>
          </TabsPanel>
          <TabsPanel value="following">
            <Text variant="piece" className="max-w-column">
              A thread you are in comes back when someone adds a stitch to it.
            </Text>
            <Text variant="meta" className="mt-2">
              Quiet, and only when there is something to read.
            </Text>
          </TabsPanel>
        </Tabs>
      </Section>

      <Separator />

      <Section title="Segmented control and toggle" note="Mono labels. The selected one is ink-filled, inside a hairline group border.">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-4">
            <SegmentedControl aria-label="Sign as" defaultValue="anonymous">
              <SegmentedControlIndicator />
              <SegmentedControlItem value="named">Named</SegmentedControlItem>
              <SegmentedControlItem value="anonymous">Anonymous</SegmentedControlItem>
            </SegmentedControl>
            <Text variant="meta">Sign as · locks with your first stitch in a thread</Text>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <SegmentedControl aria-label="Form" defaultValue="fragment">
              <SegmentedControlIndicator />
              <SegmentedControlItem value="story">Story</SegmentedControlItem>
              <SegmentedControlItem value="poem">Poem</SegmentedControlItem>
              <SegmentedControlItem value="lyric">Lyric</SegmentedControlItem>
              <SegmentedControlItem value="fragment">Fragment</SegmentedControlItem>
            </SegmentedControl>
            <Text variant="meta">Form · locked when the thread opens</Text>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <SegmentedControl aria-label="Sign as moth light" defaultValue="named">
              <SegmentedControlIndicator />
              <SegmentedControlItem value="named" casing="none">
                moth light
              </SegmentedControlItem>
              <SegmentedControlItem value="anonymous">Anonymous</SegmentedControlItem>
            </SegmentedControl>
            <Text variant="meta">Pen names take the casing prop as none — never uppercased for you</Text>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Toggle>
              <ToggleIcon>
                <Bookmark className="size-4" strokeWidth={1.25} aria-hidden="true" />
              </ToggleIcon>
              keep
            </Toggle>
            <ToggleGroup aria-label="Keep state" defaultValue={[]}>
              <Toggle value="keep">keep</Toggle>
              <Toggle value="seed">seed</Toggle>
              <Toggle value="knot">knot it</Toggle>
            </ToggleGroup>
          </div>
        </div>
      </Section>

      <Separator />

      <Section title="Fields" note="Label, description, and error. Input sits in a sunken well with a hairline border.">
        <div className="grid gap-6 sm:grid-cols-2">
          <Field>
            <FieldLabel>Pen name</FieldLabel>
            <Input placeholder="moth light" autoComplete="off" />
            <FieldDescription>3 to 20 characters. It signs your stitches when you choose Named.</FieldDescription>
          </Field>
          <Field invalid>
            <FieldLabel>Pen name</FieldLabel>
            <Input defaultValue="a" aria-invalid="true" autoComplete="off" />
            <FieldDescription>3 to 20 characters.</FieldDescription>
            <FieldError>Pen names need at least 3 characters.</FieldError>
          </Field>
          <Field
            count={
              <span className="text-danger">7 / 6 words</span>
            }
            error="Titles are up to 6 words."
          >
            <FieldLabel>Title</FieldLabel>
            <Input defaultValue="notes from the last train north today" aria-invalid="true" autoComplete="off" />
          </Field>
          <Field>
            <FieldLabel>Language</FieldLabel>
            <Select
              defaultValue="en"
              items={[
                { value: "en", label: "english" },
                { value: "es", label: "spanish" },
                { value: "fr", label: "french" },
              ]}
            >
              <SelectTrigger>
                <SelectValue />
                <ChevronDown className="size-4 shrink-0 text-ink-soft" strokeWidth={1.25} aria-hidden="true" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">
                  english
                  <SelectItemIndicator>
                    <Check className="size-4" strokeWidth={1.25} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
                <SelectItem value="es">
                  spanish
                  <SelectItemIndicator>
                    <Check className="size-4" strokeWidth={1.25} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
                <SelectItem value="fr">
                  french
                  <SelectItemIndicator>
                    <Check className="size-4" strokeWidth={1.25} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>One choice from a popup list. The trigger sits in the same sunken well as Input.</FieldDescription>
          </Field>
          <Text variant="meta" className="self-start">
            The Field footer pairs error text on the left with the count right-aligned.
          </Text>
        </div>
      </Section>

      <Separator />

      <Section title="Composer" note="Borderless serif writing on a floating sheet, autosized from three lines. The count turns to danger only when over.">
        <Sheet float className="max-w-2xl p-5">
          <Field>
            <div className="flex items-baseline justify-between gap-4">
              <FieldLabel>add a stitch</FieldLabel>
              <Text variant="meta">
                seed · <span className="font-serif text-piece italic">harbour</span>
              </Text>
            </div>
            <Textarea
              autosize
              value={draft}
              onValueChange={(value) => setDraft(value)}
              placeholder="The tide was already turning when we reached the wall…"
            />
            <div className="flex items-center justify-between gap-4">
              <Text variant="meta">87 words left today</Text>
              <Text variant="meta">
                <span className={wordCount > 50 ? "text-danger" : undefined}>{wordCount} of 50 words</span>
              </Text>
            </div>
          </Field>
        </Sheet>
      </Section>

      <Separator />

      <Section title="Sheet" note="Raised paper with a hairline rule. Float raises the shadow for overlays.">
        <div className="flex flex-wrap gap-4 bg-paper-sunken p-4">
          <Sheet className="p-4">
            <Text variant="ui">A sheet at rest</Text>
            <Text variant="meta" className="mt-1">
              shadow-sheet · border-rule
            </Text>
          </Sheet>
          <Sheet float className="p-4">
            <Text variant="ui">A floating sheet</Text>
            <Text variant="meta" className="mt-1">
              shadow-float · border-rule
            </Text>
          </Sheet>
        </div>
      </Section>

      <Separator />

      <Section title="Popover, hover card, and tooltip" note="Plain popovers are hairline sheets; stitch notes (variant note) take the thread colour down the left edge.">
        <div className="flex flex-wrap items-start gap-6">
          <Popover>
            <PopoverTrigger>notifications</PopoverTrigger>
            <PopoverContent sideOffset={8}>
              <div className="flex flex-col gap-2">
                <Text variant="micro">notifications</Text>
                <Text variant="ui">a hand stitched to the last train north</Text>
                <Text variant="meta">someone knotted the harbour wall</Text>
              </div>
            </PopoverContent>
          </Popover>

          <div data-thread="2">
            <Popover>
              <PopoverTrigger>stitch note</PopoverTrigger>
              <PopoverContent variant="note" sideOffset={8}>
                <div className="flex flex-col gap-2">
                  <PopoverTitle>Stitch 3</PopoverTitle>
                  <PopoverDescription>
                    <span className="text-thread">madder hand</span>
                  </PopoverDescription>
                  <Text variant="meta">stitch 3 of 7 · 42 words · 2h</Text>
                  <Text variant="piece">{stitchSample}</Text>
                  <div className="flex items-center gap-3">
                    <PopoverClose>report</PopoverClose>
                    <PopoverClose>block</PopoverClose>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          <div data-thread="5" className="max-w-column pt-2">
            <HoverCard>
              <Text variant="piece">
                {"Her stitch rests beside "}
                <HoverCardTrigger href="#kit">a plum hand</HoverCardTrigger>
                {", left there for whoever reads the thread next."}
              </Text>
              <HoverCardContent sideOffset={8}>
                <div className="flex flex-col gap-2">
                  <Text variant="meta" className="text-thread">
                    plum hand · Anonymous
                  </Text>
                  <Text variant="meta">stitch 5 of 7 · 38 words · 1h</Text>
                  <Text variant="piece">{stitchSample}</Text>
                </div>
              </HoverCardContent>
            </HoverCard>
          </div>

          <Tooltip>
            <TooltipTrigger
              aria-label="keep this thread"
              className="size-9 rounded-xs border border-rule-strong text-ink-soft transition-colors duration-calm ease-ink pointer-coarse:size-11 hover:bg-ink-ghost hover:text-ink"
            >
              <Bookmark className="size-4" strokeWidth={1.25} aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent sideOffset={6}>
              keep
              <TooltipArrow />
            </TooltipContent>
          </Tooltip>
        </div>
        <Text variant="meta">Rest on the plum hand link for the hover card. Rest on the bookmark for the tooltip.</Text>
      </Section>

      <Separator />

      <Section title="Dialog and drawer" note="A sheet over the scrim. On a phone the drawer comes from the bottom edge.">
        <div className="flex flex-wrap items-center gap-3">
          <Dialog>
            <DialogTrigger>knot this thread</DialogTrigger>
            <DialogBackdrop />
            <DialogContent>
              <DialogTitle>Knot this thread</DialogTitle>
              <DialogDescription>
                Seven hands have written here. Knotting closes the thread to new stitches, and it stays under
                Knotted to read.
              </DialogDescription>
              <Text variant="piece" className="max-w-column">
                The last stitch ends mid-sentence, on purpose, and the thread rests there.
              </Text>
              <div className="flex flex-wrap items-center justify-end gap-3">
                <DialogClose variant="quiet">keep writing</DialogClose>
                <DialogClose variant="primary">knot it</DialogClose>
              </div>
            </DialogContent>
          </Dialog>

          <Drawer>
            <DrawerTrigger>thread options</DrawerTrigger>
            <DrawerBackdrop />
            <DrawerContent>
              <DrawerHandle aria-label="Resize sheet" />
              <DrawerTitle>Thread options</DrawerTitle>
              <DrawerDescription>Kept threads stay private, under your own list.</DrawerDescription>
              <div className="flex flex-col items-stretch gap-2">
                <DrawerClose>keep this thread</DrawerClose>
                <DrawerClose variant="quiet">report a stitch</DrawerClose>
                <DrawerClose variant="danger">block this hand</DrawerClose>
              </div>
            </DrawerContent>
          </Drawer>

          <ResponsiveDialog>
            <ResponsiveDialogTrigger>open a thread</ResponsiveDialogTrigger>
            <ResponsiveDialogContent>
              <ResponsiveDialogTitle>Open a thread</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>
                One API: a centred dialog when wide, the bottom drawer when narrow.
              </ResponsiveDialogDescription>
              <Text variant="piece" className="max-w-column">
                Narrow the window or open this on a phone to see the drawer form.
              </Text>
              <div className="flex flex-wrap items-center justify-end gap-3">
                <ResponsiveDialogClose variant="quiet">close</ResponsiveDialogClose>
                <ResponsiveDialogClose variant="primary">open thread</ResponsiveDialogClose>
              </div>
            </ResponsiveDialogContent>
          </ResponsiveDialog>
        </div>
      </Section>

      <Separator />

      <Section title="Menu" note="Hairline sheet, ghost hover fill, danger only for the closing action.">
        <div className="flex flex-col items-start gap-3">
          <Menu
            onAction={(value) => {
              setMenuNote(
                value === "keep"
                  ? "kept. find it under your kept threads."
                  : value === "stitch"
                    ? "the composer would open here."
                    : value === "report"
                      ? "report noted. nothing else changes."
                      : "blocked. their stitches rest out of sight.",
              );
            }}
          >
            <MenuTrigger>thread actions</MenuTrigger>
            <MenuContent sideOffset={8}>
              <MenuItem value="keep">keep</MenuItem>
              <MenuItem value="stitch">add a stitch</MenuItem>
              <MenuSeparator />
              <MenuItem value="report">report</MenuItem>
              <MenuItem value="block" destructive>
                block this hand
              </MenuItem>
            </MenuContent>
          </Menu>
          <Text variant="meta">{menuNote}</Text>
        </div>
      </Section>

      <Separator />

      <Section title="Toast" note="Small mono sheet, bottom centre, no icons. It dismisses on its own.">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            onClick={() =>
              toast("Knotted. 7 hands.", { description: "readers will still find it under knotted." })
            }
          >
            knot it
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast("stitch published. 42 words, Anonymous.", {
                description: "it sits at the end of the thread now.",
                action: { label: "undo", onAction: () => setMenuNote("publish undone.") },
              })
            }
          >
            publish stitch
          </Button>
        </div>
      </Section>

      <Separator />

      <Section title="Separator" note="A hairline rule, horizontal or vertical, with no role when it is only decoration.">
        <div className="flex flex-col gap-4">
          <Separator decorative />
          <div className="flex h-10 items-center gap-4">
            <Text variant="meta">left</Text>
            <Separator orientation="vertical" decorative />
            <Text variant="meta">right</Text>
          </div>
        </div>
      </Section>

      <Separator />

      <Section
        title="Thread diagram"
        note="The shape of a split thread: a tied opening knot, coloured threads parting at their real splits, a tassel per ending — tied when knotted, loose when open. Pick an ending and its path lights from the tassel to the knot while the others slacken; the strip is the same diagram folded slim."
      >
        <div className="flex flex-col gap-10">
          <div className="mx-auto flex w-full max-w-column flex-col gap-2">
            <DiagramDemo strands={loomDemoStrands} handsMap={loomDemoHands} startsFolded={false} autoFold={false} />
            <Text variant="meta">the maximal thread — three strands, splits at different depths, the long one knotted. pick an ending.</Text>
          </div>
          <div className="mx-auto flex w-full max-w-column flex-col gap-2">
            <DiagramDemo strands={loomDemoStrands} handsMap={loomDemoHands} startsFolded autoFold />
            <Text variant="meta">folded to the strip once a strand is picked. tap the strip to unfold it.</Text>
          </div>
          <div className="mx-auto flex w-full max-w-column flex-col gap-2">
            <DiagramDemo strands={letterDemoStrands} handsMap={letterDemoHands} startsFolded={false} autoFold={false} />
            <Text variant="meta">two strands, splitting after the third stitch.</Text>
          </div>
        </div>
      </Section>

      <Separator />

      <Section
        title="Sound"
        note="Everything is on the desk: nib, paper, thread, wood. Sound starts on the first click, and music only when turned on."
      >
        <SoundSection />
      </Section>

      <Separator />

      <footer className="flex flex-col gap-2 pb-4">
        <div className="flex items-center gap-3">
          <span className="size-2.5 rounded-full bg-seal" />
          <Text variant="ui">Today is kept.</Text>
        </div>
        <Text variant="meta">87 words left today · the seal marks one thing per screen</Text>
      </footer>
    </main>
  );
}
