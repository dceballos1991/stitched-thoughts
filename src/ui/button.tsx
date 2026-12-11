"use client";

import type { ComponentProps } from "react";
import { Button as SdkButton } from "@ui-sdk/react/button";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "quiet";
export type ButtonSize = "sm" | "md";

type SdkButtonProps = ComponentProps<typeof SdkButton>;

export type ButtonProps = Omit<SdkButtonProps, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-meta",
  md: "h-9 px-4 text-ui",
};

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "border border-ink bg-ink text-paper hover:bg-ink-soft active:border-seal active:bg-seal active:text-seal-ink data-disabled:border-rule data-disabled:bg-transparent data-disabled:text-ink-faint disabled:border-rule disabled:bg-transparent disabled:text-ink-faint",
  secondary:
    "border border-rule-strong bg-transparent text-ink hover:bg-ink-ghost active:bg-ink-ghost data-disabled:border-rule data-disabled:text-ink-faint disabled:border-rule disabled:text-ink-faint",
  quiet:
    "border border-transparent bg-transparent text-ink-soft decoration-rule-strong underline-offset-4 hover:text-ink hover:underline active:text-ink data-disabled:text-ink-faint disabled:text-ink-faint",
};

export function buttonClassName(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  className?: string,
): string {
  return cx(
    "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xs font-mono transition-colors duration-calm ease-ink select-none data-pending:opacity-60",
    variantClasses[variant],
    sizeClasses[size],
    className,
  );
}

function iconButtonClassName(
  variant: ButtonVariant,
  size: ButtonSize,
  className?: string,
): string {
  return cx(
    "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xs font-mono transition-colors duration-calm ease-ink select-none data-pending:opacity-60",
    variantClasses[variant],
    size === "sm" ? "size-8 text-meta" : "size-9 text-ui",
    className,
  );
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
  ...props
}: IconButtonProps) {
  return (
    <SdkButton
      {...props}
      className={iconButtonClassName(variant, size, className)}
    />
  );
}
