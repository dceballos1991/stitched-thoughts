"use client";

import type { ComponentProps } from "react";
import {
  Tooltip as SdkTooltip,
  TooltipArrow as SdkTooltipArrow,
  TooltipContent as SdkTooltipContent,
  TooltipShortcut as SdkTooltipShortcut,
  TooltipTrigger as SdkTooltipTrigger,
} from "@ui-sdk/react/tooltip";
import { cx } from "./cx";

export type TooltipProps = ComponentProps<typeof SdkTooltip>;
export type TooltipTriggerProps = Omit<ComponentProps<typeof SdkTooltipTrigger>, "className"> & {
  className?: string;
};
export type TooltipContentProps = Omit<ComponentProps<typeof SdkTooltipContent>, "className"> & {
  className?: string;
};
export type TooltipArrowProps = Omit<ComponentProps<typeof SdkTooltipArrow>, "className"> & {
  className?: string;
};
export type TooltipShortcutProps = Omit<ComponentProps<typeof SdkTooltipShortcut>, "className"> & {
  className?: string;
};

export function Tooltip(props: TooltipProps) {
  return <SdkTooltip {...props} />;
}

export function TooltipTrigger({ className, ...props }: TooltipTriggerProps) {
  return (
    <SdkTooltipTrigger
      {...props}
      className={cx("inline-flex cursor-pointer items-center justify-center", className)}
    />
  );
}

export function TooltipContent({ className, ...props }: TooltipContentProps) {
  return (
    <SdkTooltipContent
      {...props}
      className={cx(
        "rounded-xs bg-ink px-2 py-1 font-mono text-meta text-paper shadow-float outline-none transition-opacity duration-quick ease-ink origin-(--transform-origin) data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function TooltipArrow({ className, ...props }: TooltipArrowProps) {
  return <SdkTooltipArrow {...props} className={cx("size-2 rotate-45 bg-ink", className)} />;
}

export function TooltipShortcut({ className, ...props }: TooltipShortcutProps) {
  return <SdkTooltipShortcut {...props} className={cx("ml-2 text-paper opacity-60", className)} />;
}
