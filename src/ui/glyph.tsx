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
  Leaf,
  Link2,
  Pause,
  Pencil,
  Smartphone,
  Plus,
  Printer,
  Settings,
  Share2,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import { cx } from "./cx";

/* Established symbols only (btn-redo): text actions carry no leading
   glyph — the fine underline is the touch signal. A glyph remains
   where it is the app's established symbol: the back arrow on back
   links, menu-row icons, disclosure chevrons, the follow toggle's
   state pair, icon-only buttons. The glyph inherits the label's ink
   tier (currentColor), sizes itself to the label (1.05em in
   globals.css), and nudges toward its direction on press — see the
   [data-glyph] rules in globals.css. */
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
