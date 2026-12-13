import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

export type TextVariant = "display" | "title" | "piece" | "ui" | "meta" | "micro";
export type TextTag = "p" | "span" | "h1" | "h2" | "h3" | "div";

export type TextProps = HTMLAttributes<HTMLElement> & {
  as?: TextTag;
  variant?: TextVariant;
  /** Balance the lines (Tailwind `text-balance`) for serif intros and headings. */
  balance?: boolean;
  children?: ReactNode;
};

const variantClasses: Record<TextVariant, string> = {
  display: "font-serif text-display text-ink",
  title: "font-serif text-title text-ink",
  piece: "font-serif text-piece text-ink",
  ui: "font-mono text-ui text-ink",
  meta: "font-mono text-meta text-ink-soft",
  micro: "font-mono text-micro uppercase text-ink-faint",
};

/*
 * Role helpers for interactive text (btn-redo, the underline system).
 * These live here, not in button.tsx, so server components can call
 * them (button.tsx is a client module). Sizing stays with the caller
 * where the row sets it; the helpers carry colour + underline role.
 *
 * Role 3/4/6 helpers carry the underline via utilities (rule at rest,
 * thickened on hover/press). Role 5 (meta) carries no rule at rest;
 * the `tx-action` hook class drives its hover/press rule in
 * globals.css (fine-pointer hover previews it, press draws it on
 * every pointer, focus-visible underlines via utilities).
 */

/** Role 3: a standalone ink text-action anchor twin of `quiet` —
 * fine 1px rule-strong underline at rest (generous 8px offset;
 * meta-size callers pass underline-offset-4), rule to full ink at
 * 2px on hover/press. No leading glyph; 44px tall always. The glyph
 * exceptions (colour-audit icon rule) are the back arrow on back
 * links, the share glyph on share actions, and download on "save as
 * image" — established symbols whose word alone doesn't carry them. */
export function textActionClassName(className?: string): string {
  return cx(
    "inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap font-mono text-ui text-ink underline decoration-1 decoration-rule-strong underline-offset-8 transition-colors duration-quick ease-ink hover:decoration-ink hover:decoration-2 active:text-ink active:decoration-ink active:decoration-2",
    className,
  );
}

/** Role 5, standalone: the muted meta door (your-move rows, recovery
 * links, settings doors, read-all slots). Ink-soft at rest, no rule;
 * rule on fine-pointer hover and on press (tx-action), ink + rule on
 * keyboard focus. No leading glyph except the back arrow (above). */
export function navActionClassName(className?: string): string {
  return cx(
    "tx-action inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap font-mono text-ui text-ink-soft transition-colors duration-quick ease-ink hover:text-ink focus-visible:text-ink focus-visible:underline active:text-ink",
    className,
  );
}

/** Role 5, inline: a link inside a meta line (tags, timestamps, meta
 * parts, read-all counts). Ink-soft, never ruled at rest; rule on
 * hover/focus only. Layout (inline-flex, min-height, face, size)
 * stays the caller's. */
export function navLinkClassName(className?: string): string {
  return cx(
    "tx-action text-ink-soft decoration-rule-strong underline-offset-4 transition-colors duration-quick ease-ink hover:text-ink focus-visible:text-ink focus-visible:underline active:text-ink",
    className,
  );
}

/** Role 4: a link inside a sentence of copy. Ink with the fine rule
 * at rest, offset 4; hover/press to full ink at 2px. Flows inline
 * like prose — no flex, no minimum height (line-height target). */
export function inlineLinkClassName(className?: string): string {
  return cx(
    "text-ink underline decoration-1 decoration-rule-strong underline-offset-4 transition-colors duration-quick ease-ink hover:decoration-ink hover:decoration-2 active:decoration-ink active:decoration-2",
    className,
  );
}

/** Role 6: the destructive anchor twin — role 3's frame in danger
 * ink, fine danger rule at rest (offset 8), thickened on press. */
export function dangerActionClassName(className?: string): string {
  return cx(
    "inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap font-mono text-ui text-danger underline decoration-1 decoration-danger underline-offset-8 transition-colors duration-quick ease-ink hover:decoration-2 active:text-danger active:decoration-2",
    className,
  );
}

/** Role 1 frame for server-rendered forms that must ship no client
 * script (magic-link continue): the primary variant's classes as a
 * plain function. Keep in step with `primary` in button.tsx. */
export function primaryButtonClassName(className?: string): string {
  return cx(
    "inline-flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xs border border-ink bg-ink px-4 font-mono text-ui text-paper transition-colors duration-quick ease-ink select-none hover:bg-ink-soft active:border-ink-soft active:bg-ink-soft pointer-coarse:h-11",
    className,
  );
}

export function Text({ as = "p", variant = "ui", balance = false, className, children, ...props }: TextProps) {
  const classes = cx(variantClasses[variant], balance ? "text-balance" : null, className);
  switch (as) {
    case "h1":
      return (
        <h1 {...props} className={classes}>
          {children}
        </h1>
      );
    case "h2":
      return (
        <h2 {...props} className={classes}>
          {children}
        </h2>
      );
    case "h3":
      return (
        <h3 {...props} className={classes}>
          {children}
        </h3>
      );
    case "span":
      return (
        <span {...props} className={classes}>
          {children}
        </span>
      );
    case "div":
      return (
        <div {...props} className={classes}>
          {children}
        </div>
      );
    default:
      return (
        <p {...props} className={classes}>
          {children}
        </p>
      );
  }
}
