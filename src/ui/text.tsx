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
