"use client";

import type { ComponentProps } from "react";
import {
  SegmentedControl as SdkSegmentedControl,
  SegmentedControlIndicator as SdkSegmentedControlIndicator,
  SegmentedControlItem as SdkSegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { cx } from "./cx";

export type SegmentedControlProps = Omit<ComponentProps<typeof SdkSegmentedControl>, "className"> & {
  className?: string;
};

/** `uppercase` (default) for short labels; `none` keeps the caller's casing, e.g. a pen name. */
export type SegmentedControlItemCasing = "uppercase" | "none";

export type SegmentedControlItemProps = Omit<ComponentProps<typeof SdkSegmentedControlItem>, "className"> & {
  casing?: SegmentedControlItemCasing;
  className?: string;
};
export type SegmentedControlIndicatorProps = Omit<
  ComponentProps<typeof SdkSegmentedControlIndicator>,
  "className"
> & { className?: string };

export function SegmentedControl({ className, ...props }: SegmentedControlProps) {
  return (
    <SdkSegmentedControl
      {...props}
      className={cx(
        "relative inline-flex items-center gap-0.5 rounded-xs border border-rule p-0.5 data-disabled:opacity-60 pointer-coarse:p-0",
        className,
      )}
    />
  );
}

export function SegmentedControlItem({ casing = "uppercase", className, ...props }: SegmentedControlItemProps) {
  return (
    <SdkSegmentedControlItem
      {...props}
      className={cx(
        "relative z-10 inline-flex h-8 cursor-pointer items-center justify-center rounded-xs px-3 font-mono text-meta text-ink-soft transition-colors duration-quick ease-ink pointer-coarse:h-11 hover:text-ink active:text-ink focus-visible:-outline-offset-2 data-checked:text-paper data-disabled:text-ink-faint",
        casing === "none" ? "normal-case tracking-normal" : "tracking-wider uppercase",
        className,
      )}
    />
  );
}

export function SegmentedControlIndicator({ className, ...props }: SegmentedControlIndicatorProps) {
  return (
    <SdkSegmentedControlIndicator
      {...props}
      className={cx(
        "invisible absolute top-(--segmented-control-indicator-top) left-(--segmented-control-indicator-left) h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) rounded-xs bg-ink transition-all duration-calm ease-ink data-visible:visible",
        className,
      )}
    />
  );
}
