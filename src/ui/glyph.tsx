import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  Image,
  Info,
  Leaf,
  Link2,
  LogOut,
  Pause,
  Pencil,
  Smartphone,
  Sprout,
  Plus,
  Printer,
  Settings,
  Share2,
  Undo2,
  User,
  X,
  type LucideIcon,
} from "lucide-react";
import { cx } from "./cx";

/* btn-c (GLYPH-LED): every standalone text action leads with a small
   purposeful glyph in the mono UI face. The glyph inherits the label's
   ink tier (currentColor), sizes itself to the label (1.05em in
   globals.css), and nudges toward its direction on press — see the
   [data-glyph] rules in globals.css. Inline prose links never carry
   one; their underline is the affordance. */
export type GlyphName =
  | "arrow-right"
  | "arrow-left"
  | "arrow-up-right"
  | "link"
  | "copy"
  | "share"
  | "plus"
  | "check"
  | "download"
  | "image"
  | "printer"
  | "x"
  | "undo"
  | "swap"
  | "chevron-down"
  | "leaf"
  | "gear"
  | "person"
  | "sprout"
  | "info"
  | "sign-out"
  | "pencil"
  | "pause"
  | "phone";

const glyphIcons: Record<GlyphName, LucideIcon> = {
  "arrow-right": ArrowRight,
  "arrow-left": ArrowLeft,
  "arrow-up-right": ArrowUpRight,
  link: Link2,
  copy: Copy,
  share: Share2,
  plus: Plus,
  check: Check,
  download: Download,
  image: Image,
  printer: Printer,
  x: X,
  undo: Undo2,
  swap: ArrowLeftRight,
  "chevron-down": ChevronDown,
  leaf: Leaf,
  gear: Settings,
  person: User,
  sprout: Sprout,
  info: Info,
  "sign-out": LogOut,
  pencil: Pencil,
  pause: Pause,
  phone: Smartphone,
};

export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  const Icon = glyphIcons[name];
  return (
    <span aria-hidden="true" data-glyph={name} className={cx("inline-flex shrink-0 items-center justify-center", className)}>
      <Icon className="size-full" strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
}
