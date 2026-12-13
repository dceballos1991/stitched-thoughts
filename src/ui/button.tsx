"use client";

import { Children, cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Button as SdkButton } from "@ui-sdk/react/button";
import { cx } from "./cx";
import { Glyph, type GlyphName } from "./glyph";

/*
 * The one intentional text-action system (btn-final, combined from
 * btn-a's fine rule, btn-b's seal chip and btn-c's glyph-led rows).
 * Seven roles; the variant name is the role:
 *   primary   filled ink — the one commit per surface.
 *   secondary outline — sentence-length actions beside a primary.
 *   quiet     role 3 text action, primary tier (ink, glyph-led).
 *   muted     role 3 text action, tertiary tier (ink-soft: close,
 *             cancel, not yet, clear, undo, change., more., report).
 *   moment    role 4 — btn-b's hairline chip with the seal share
 *             glyph; ONLY the thread-end "share this thread.".
 *   danger    role 7 — text action in danger, with confirmation.
 *   plain     chrome trigger (meter, avatar/name, sound, swell rows)
 *             whose glyph/meter/row affords — never underlined.
 * Anchor twins live in text.tsx (server-safe). Glyph-less quiet /
 * muted / danger buttons take btn-a's fine rule at rest; glyph-led
 * ones drop it and ride the glyph press nudge (globals.css).
 */
export type ButtonVariant =
  | "primary"
  | "secondary"
  | "quiet"
  | "muted"
  | "moment"
  | "danger"
  | "plain";
export type ButtonSize = "sm" | "md";

type SdkButtonProps = ComponentProps<typeof SdkButton>;

export type ButtonProps = Omit<SdkButtonProps, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /* A purposeful leading glyph (see glyph.tsx press nudge). The
     moment variant colours it seal; callers never style it. */
  glyph?: GlyphName;
  className?: string;
};

/* Coarse pointers get a 44px target (DESIGN.md); the label size stays put. */
const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-meta pointer-coarse:h-11",
  md: "h-9 px-4 text-ui pointer-coarse:h-11",
};

/* The ruled rest frame shared by glyph-less role-3/7 buttons (btn-a):
   1px rule-strong at rest, ink + 2px on hover/press, dropped when
   disabled. Glyph-led buttons cancel the line via buttonClassName. */
const ruledRest =
  "tx-action underline decoration-1 decoration-rule-strong underline-offset-4 transition-colors duration-quick ease-ink hover:decoration-ink hover:decoration-2 active:decoration-ink active:decoration-2 data-disabled:no-underline disabled:no-underline";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "border border-ink bg-ink text-paper hover:bg-ink-soft active:border-seal active:bg-seal active:text-seal-ink data-disabled:border-rule-strong data-disabled:bg-transparent data-disabled:text-ink-faint disabled:border-rule-strong disabled:bg-transparent disabled:text-ink-faint",
  secondary:
    "border border-rule-strong bg-transparent text-ink hover:bg-ink-wash active:bg-ink-wash data-disabled:border-rule data-disabled:text-ink-faint disabled:border-rule disabled:text-ink-faint",
  quiet: `border border-transparent bg-transparent text-ink active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint ${ruledRest}`,
  muted: `border border-transparent bg-transparent text-ink-soft hover:text-ink active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint ${ruledRest}`,
  /* Role 4, ported from btn-b's chip: hairline border, paper-raised
     fill at rest so it lifts off the writing without a second
     filled button; the share glyph wears seal (see Button). */
  moment:
    "rounded-sm border border-rule-strong bg-paper-raised text-ink hover:bg-ink-wash active:border-ink active:bg-paper-raised data-disabled:border-rule data-disabled:text-ink-faint disabled:border-rule disabled:text-ink-faint",
  danger:
    "tx-action border border-transparent bg-transparent text-danger underline decoration-1 decoration-danger underline-offset-4 transition-colors duration-quick ease-ink hover:decoration-danger hover:decoration-2 active:text-danger active:decoration-danger active:decoration-2 data-disabled:text-ink-faint data-disabled:no-underline disabled:text-ink-faint disabled:no-underline",
  plain:
    "border border-transparent bg-transparent text-ink-soft transition-colors duration-quick ease-ink hover:bg-ink-wash hover:text-ink active:bg-ink-wash active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint",
};

/* Glyph-only buttons never carry the text rule: the glyph shape is
   the affordance (btn-a's icon map, kept from btn-c's colours). */
const iconVariantClasses: Record<ButtonVariant, string> = {
  primary: variantClasses.primary,
  secondary: variantClasses.secondary,
  quiet:
    "border border-transparent bg-transparent text-ink transition-colors duration-quick ease-ink data-disabled:text-ink-faint disabled:text-ink-faint",
  muted:
    "border border-transparent bg-transparent text-ink-soft transition-colors duration-quick ease-ink hover:text-ink active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint",
  moment: variantClasses.moment,
  danger:
    "border border-transparent bg-transparent text-danger transition-colors duration-quick ease-ink active:text-danger data-disabled:text-ink-faint disabled:text-ink-faint",
  plain: variantClasses.plain,
};

/* Press feedback rides duration-quick (perf-nav P6): the active state
   itself lands in the same frame as the press; only its colour settles
   over 140 ms, so a tap never waits on a 260 ms calm transition. */
const baseClasses =
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xs font-mono transition-colors duration-quick ease-ink select-none data-pending:opacity-60";

/* `glyphLed` drops the ruled rest frame: a leading glyph (btn-c) is
   the touch affordance, and the press rule arrives via globals.css
   `.tx-action:active` instead. Trigger wrappers pass it when they
   render a glyph; render-element triggers style themselves. */
export function buttonClassName(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  className?: string,
  glyphLed = false,
): string {
  const dropRule =
    glyphLed && (variant === "quiet" || variant === "muted" || variant === "danger")
      ? "no-underline"
      : null;
  return cx(baseClasses, variantClasses[variant], dropRule, sizeClasses[size], className);
}

function iconButtonClassName(
  variant: ButtonVariant,
  size: ButtonSize,
  className?: string,
): string {
  return cx(
    baseClasses,
    iconVariantClasses[variant],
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

export function Button({ variant = "primary", size = "md", glyph, className, children, ...props }: ButtonProps) {
  const content =
    glyph !== undefined && typeof children !== "function" ? (
      <>
        <Glyph name={glyph} className={variant === "moment" ? "text-seal" : undefined} />
        {children}
      </>
    ) : (
      children
    );
  return (
    <SdkButton {...props} className={buttonClassName(variant, size, className, glyph !== undefined)}>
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
