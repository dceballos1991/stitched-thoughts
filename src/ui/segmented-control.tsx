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
export type SegmentedControlItemProps = Omit<ComponentProps<typeof SdkSegmentedControlItem>, "className"> & {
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
        "relative inline-flex items-center gap-0.5 rounded-xs border border-rule p-0.5 data-disabled:opacity-60",
        className,
      )}
    />
  );
}

export function SegmentedControlItem({ className, ...props }: SegmentedControlItemProps) {
  return (
    <SdkSegmentedControlItem
      {...props}
      className={cx(
        "relative z-10 inline-flex h-8 cursor-pointer items-center justify-center rounded-xs px-3 font-mono text-meta tracking-wider text-ink-soft uppercase transition-colors duration-calm ease-ink hover:text-ink data-checked:text-paper data-disabled:text-ink-faint",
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
