import {
  ArrowLeft,
  ChevronDown,
  CircleUserRound,
  Download,
  Info,
  LogOut,
  Settings,
  Share2,
  Sprout,
  type LucideIcon,
} from "lucide-react";
import { cx } from "./cx";

/* Established symbols only (colour-audit icon rule): a glyph appears
   only where it is the app's established symbol for the action and
   adds meaning the word alone doesn't carry — the back arrow on back
   links, share on share actions, download on "save as image", the
   account menu's five suited icons, and the disclosure chevron on
   the account trigger (a pen name alone doesn't say "menu"). Text
   actions otherwise carry no leading glyph: the fine underline is
   the touch signal. The glyph inherits the label's ink tier
   (currentColor), sizes itself to the label (1.05em in globals.css),
   and nudges toward its direction on press — see the [data-glyph]
   rules in globals.css. */
export type GlyphName =
  | "arrow-left"
  | "share"
  | "download"
  | "chevron-down"
  | "gear"
  | "person"
  | "sprout"
  | "info"
  | "sign-out";

const glyphIcons: Record<GlyphName, LucideIcon> = {
  "arrow-left": ArrowLeft,
  share: Share2,
  download: Download,
  "chevron-down": ChevronDown,
  gear: Settings,
  person: CircleUserRound,
  sprout: Sprout,
  info: Info,
  "sign-out": LogOut,
};

export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  const Icon = glyphIcons[name];
  return (
    <span aria-hidden="true" data-glyph={name} className={cx("inline-flex shrink-0 items-center justify-center", className)}>
      <Icon className="size-full" strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
}
