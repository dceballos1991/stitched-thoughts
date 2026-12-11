"use client";

import type { ComponentProps } from "react";
import {
  Popover as SdkPopover,
  PopoverArrow as SdkPopoverArrow,
  PopoverClose as SdkPopoverClose,
  PopoverContent as SdkPopoverContent,
  PopoverDescription as SdkPopoverDescription,
  PopoverTitle as SdkPopoverTitle,
  PopoverTrigger as SdkPopoverTrigger,
} from "@ui-sdk/react/popover";
import type { ButtonSize, ButtonVariant } from "./button";
import { buttonClassName } from "./button";
import { cx } from "./cx";

export type PopoverProps = ComponentProps<typeof SdkPopover>;
export type PopoverContentProps = Omit<ComponentProps<typeof SdkPopoverContent>, "className"> & { className?: string };
export type PopoverTitleProps = Omit<ComponentProps<typeof SdkPopoverTitle>, "className"> & { className?: string };
export type PopoverDescriptionProps = Omit<ComponentProps<typeof SdkPopoverDescription>, "className"> & { className?: string };
export type PopoverArrowProps = Omit<ComponentProps<typeof SdkPopoverArrow>, "className"> & { className?: string };
export type PopoverTriggerProps = Omit<ComponentProps<typeof SdkPopoverTrigger>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
};
export type PopoverCloseProps = Omit<ComponentProps<typeof SdkPopoverClose>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
};

export function Popover(props: PopoverProps) {
  return <SdkPopover {...props} />;
}

export function PopoverTrigger({ variant = "secondary", size = "md", className, ...props }: PopoverTriggerProps) {
  return <SdkPopoverTrigger {...props} className={buttonClassName(variant, size, className)} />;
}

export function PopoverContent({ className, ...props }: PopoverContentProps) {
  return (
    <SdkPopoverContent
      {...props}
      className={cx(
        "w-72 max-w-(--available-width) rounded-xs border border-rule border-l-2 border-l-thread bg-paper-raised p-4 text-ink shadow-float outline-none transition-all duration-calm ease-ink origin-(--transform-origin) data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function PopoverTitle({ className, ...props }: PopoverTitleProps) {
  return <SdkPopoverTitle {...props} className={cx("font-serif text-title text-ink", className)} />;
}

export function PopoverDescription({ className, ...props }: PopoverDescriptionProps) {
  return (
    <SdkPopoverDescription {...props} className={cx("font-mono text-meta text-ink-faint", className)} />
  );
}

export function PopoverClose({ variant = "quiet", size = "sm", className, ...props }: PopoverCloseProps) {
  return <SdkPopoverClose {...props} className={buttonClassName(variant, size, className)} />;
}

export function PopoverArrow({ className, ...props }: PopoverArrowProps) {
  return <SdkPopoverArrow {...props} className={cx("size-2 rotate-45 bg-paper-raised", className)} />;
}
