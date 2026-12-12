"use client";

import type { ComponentProps } from "react";
import {
  Toggle as SdkToggle,
  ToggleGroup as SdkToggleGroup,
  ToggleIcon as SdkToggleIcon,
} from "@ui-sdk/react/toggle";
import { cx } from "./cx";

export type ToggleVariant = "default" | "icon";

export type ToggleProps = Omit<ComponentProps<typeof SdkToggle>, "className"> & {
  variant?: ToggleVariant;
  className?: string;
};
export type ToggleGroupProps = Omit<ComponentProps<typeof SdkToggleGroup>, "className"> & { className?: string };
export type ToggleIconProps = Omit<ComponentProps<typeof SdkToggleIcon>, "className"> & { className?: string };

/*
 * "default" presses ink-filled (bg-ink, paper label). "icon" leaves the
 * button's background and border unchanged when pressed, so only the glyph
 * inside it can fill (e.g. a kept bookmark) — the press never floods.
 */
const variantClasses: Record<ToggleVariant, string> = {
  default:
    "data-pressed:border-ink data-pressed:bg-ink data-pressed:text-paper data-pressed:hover:text-paper",
  icon: "",
};

export function Toggle({ variant = "default", className, ...props }: ToggleProps) {
  return (
    <SdkToggle
      {...props}
      className={cx(
        "inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-xs border border-transparent px-3 font-mono text-ui text-ink-soft transition-colors duration-calm ease-ink select-none pointer-coarse:h-11 hover:bg-ink-ghost hover:text-ink data-disabled:text-ink-faint",
        variantClasses[variant],
        className,
      )}
    />
  );
}

export function ToggleGroup({ className, ...props }: ToggleGroupProps) {
  return (
    <SdkToggleGroup
      {...props}
      className={cx("inline-flex items-center gap-0.5 rounded-xs border border-rule p-0.5", className)}
    />
  );
}

export function ToggleIcon({ className, ...props }: ToggleIconProps) {
  return (
    <SdkToggleIcon {...props} className={cx("inline-flex size-4 items-center justify-center", className)} />
  );
}
