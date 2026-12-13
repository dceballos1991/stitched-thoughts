"use client";

import { Children, cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Button as SdkButton } from "@ui-sdk/react/button";
import { cx } from "./cx";

/*
 * The underline system (btn-redo, direction A with strict hierarchy).
 * The variant name is the role; colour never decorates:
 *   primary   role 1 — filled ink, at most one per surface.
 *   secondary role 2 — ink hairline outline, no fill, ink text. The
 *             thread-end "share this thread." is this button.
 *   quiet     role 3 — standalone text action: ink text with a fine
 *             1px rule-strong underline at rest (generous offset, see
 *             buttonClassName); hover/press darken the rule to full
 *             ink at 2px. No leading glyph: the rule is the touch
 *             signal. Disabled drops the rule and goes ink-faint.
 *   danger    role 6 — the same text action in the danger colour;
 *             danger means it destroys something, and nothing else.
 *   plain     chrome trigger (meter, avatar/name, sound, swell rows)
 *             whose glyph/meter/row affords — never underlined.
 * Anchor twins live in text.tsx (server-safe): textActionClassName
 * (role 3), inlineLinkClassName (role 4), navActionClassName /
 * navLinkClassName (role 5 meta), dangerActionClassName (role 6).
 * Seal is never used on a control at rest; the primary press keeps
 * its pre-existing seal fill as press feedback only.
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger" | "plain";
export type ButtonSize = "sm" | "md";

type SdkButtonProps = ComponentProps<typeof SdkButton>;

export type ButtonProps = Omit<SdkButtonProps, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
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
  /* Role 3: ink text, fine rule at rest (offset set in buttonClassName),
     rule to full ink at 2px on hover/press; disabled unruled + faint. */
  quiet:
    "border border-transparent bg-transparent text-ink underline decoration-1 decoration-rule-strong transition-colors duration-quick ease-ink hover:decoration-ink hover:decoration-2 active:decoration-ink active:decoration-2 data-disabled:text-ink-faint data-disabled:no-underline disabled:text-ink-faint disabled:no-underline",
  /* Role 6: the role-3 frame in danger; the rule stays danger. */
  danger:
    "border border-transparent bg-transparent text-danger underline decoration-1 decoration-danger transition-colors duration-quick ease-ink hover:decoration-2 active:text-danger active:decoration-2 data-disabled:text-ink-faint data-disabled:no-underline disabled:text-ink-faint disabled:no-underline",
  plain:
    "border border-transparent bg-transparent text-ink-soft transition-colors duration-quick ease-ink hover:bg-ink-wash hover:text-ink active:bg-ink-wash active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint",
};

/* Glyph-only buttons never carry the text rule: the glyph shape is
   the affordance (icon-only header buttons, card toggles). */
const iconVariantClasses: Record<ButtonVariant, string> = {
  primary: variantClasses.primary,
  secondary: variantClasses.secondary,
  quiet:
    "border border-transparent bg-transparent text-ink transition-colors duration-quick ease-ink data-disabled:text-ink-faint disabled:text-ink-faint",
  danger:
    "border border-transparent bg-transparent text-danger transition-colors duration-quick ease-ink active:text-danger data-disabled:text-ink-faint disabled:text-ink-faint",
  plain: variantClasses.plain,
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
  /* The text action's offset is generous at ui size and tighter at
     meta size, where 8px would crowd the row below; a call site may
     still override it (cx resolves last-wins). */
  const actionOffset =
    variant === "quiet" || variant === "danger"
      ? size === "sm"
        ? "underline-offset-4"
        : "underline-offset-8"
      : null;
  return cx(baseClasses, variantClasses[variant], actionOffset, sizeClasses[size], className);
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

export function Button({ variant = "primary", size = "md", className, ...props }: ButtonProps) {
  return <SdkButton {...props} className={buttonClassName(variant, size, className)} />;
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
