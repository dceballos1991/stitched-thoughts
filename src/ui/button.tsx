"use client";

import { Children, cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Button as SdkButton } from "@ui-sdk/react/button";
import { cx } from "./cx";
import { Glyph, type GlyphName } from "./glyph";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "muted";
export type ButtonSize = "sm" | "md";

type SdkButtonProps = ComponentProps<typeof SdkButton>;

export type ButtonProps = Omit<SdkButtonProps, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /* btn-c (GLYPH-LED): a purposeful glyph leading the label. Required
     in spirit for every standalone text action (quiet/muted); the
     press nudge rides globals.css [data-glyph] rules. */
  glyph?: GlyphName;
  className?: string;
};

/* Coarse pointers get a 44px target (DESIGN.md); the label size stays put. */
const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-meta pointer-coarse:h-11",
  md: "h-9 px-4 text-ui pointer-coarse:h-11",
};

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "border border-ink bg-ink text-paper hover:bg-ink-soft active:border-seal active:bg-seal active:text-seal-ink data-disabled:border-rule-strong data-disabled:bg-transparent data-disabled:text-ink-faint disabled:border-rule-strong disabled:bg-transparent disabled:text-ink-faint",
  secondary:
    "border border-rule-strong bg-transparent text-ink hover:bg-ink-wash active:bg-ink-wash data-disabled:border-rule data-disabled:text-ink-faint disabled:border-rule disabled:text-ink-faint",
  /* btn-c (GLYPH-LED) tiers: quiet is the primary text action (full
     ink, glyph-led, never underlined — underline is reserved for
     inline prose links); muted is the tertiary tier (ink-soft, still
     ≥4.5:1, glyph-led where a purposeful glyph exists). Ink-faint is
     never an interactive tier. */
  quiet:
    "border border-transparent bg-transparent text-ink active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint",
  muted:
    "border border-transparent bg-transparent text-ink-soft hover:text-ink active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint",
};

/* Press feedback rides duration-quick (perf-nav P6): the active state
   itself lands in the same frame as the press; only its colour settles
   over 140 ms, so a tap never waits on a 260 ms calm transition. */
const baseClasses =
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xs font-mono transition-colors duration-quick ease-ink select-none data-pending:opacity-60";

export function buttonClassName(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  className?: string,
): string {
  return cx(baseClasses, variantClasses[variant], sizeClasses[size], className);
}

function iconButtonClassName(
  variant: ButtonVariant,
  size: ButtonSize,
  className?: string,
): string {
  return cx(
    baseClasses,
    variantClasses[variant],
    /* Glyphs read on the fibre texture at full ink, not ink-soft (design#18). */
    variant === "quiet" ? "text-ink" : null,
    size === "sm" ? "size-8 text-meta" : "size-9 text-ui",
    "pointer-coarse:size-11",
    className,
  );
}

/* Lucide glyphs inside an IconButton stroke at 1.5 unless the caller chose otherwise. */
function withIconStroke(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) {
      return child;
    }
    const element = child as ReactElement<Record<string, unknown>>;
    if (element.props.strokeWidth !== undefined) {
      return child;
    }
    return cloneElement(element, { strokeWidth: 1.5 });
  });
}

/* Standalone text-action links (IntentLink/Link/button hand-rolled
   rows): the link twins of quiet/muted. Glyph-led at the call site via
   <Glyph>; 44px tall on every pointer (min-h-11) without growing the
   label. Prose links inside sentences use proseLinkClass instead. */
export const textActionClass =
  "inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap font-mono text-ui text-ink transition-colors duration-quick ease-ink active:text-ink";
export const textActionMutedClass =
  "inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap font-mono text-ui text-ink-soft transition-colors duration-quick ease-ink hover:text-ink active:text-ink";
/* Inline prose links: underlined at rest, in the sentence's own ink.
   The only underline that survives btn-c's no-underline rule for
   standalone actions. */
export const proseLinkClass =
  "underline decoration-rule-strong underline-offset-4 transition-colors duration-quick ease-ink hover:text-ink active:text-ink";

export function Button({ variant = "primary", size = "md", glyph, className, children, ...props }: ButtonProps) {
  const content =
    glyph !== undefined && typeof children !== "function" ? (
      <>
        <Glyph name={glyph} />
        {children}
      </>
    ) : (
      children
    );
  return (
    <SdkButton {...props} className={buttonClassName(variant, size, className)}>
      {content}
    </SdkButton>
  );
}

export type IconButtonProps = Omit<SdkButtonProps, "className" | "aria-label"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  "aria-label": string;
};

export function IconButton({
  variant = "quiet",
  size = "md",
  className,
  children,
  ...props
}: IconButtonProps) {
  const content = typeof children === "function" ? children : withIconStroke(children);
  return (
    <SdkButton {...props} className={iconButtonClassName(variant, size, className)}>
      {content}
    </SdkButton>
  );
}
