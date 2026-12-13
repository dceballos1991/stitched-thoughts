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
import { useOpenSound } from "./sound/use-open-sound";

export type PopoverProps = ComponentProps<typeof SdkPopover>;
export type PopoverVariant = "plain" | "note";

/*
 * `plain` (default): an ordinary sheet with a hairline border all round.
 * `note`: the stitch note — a 2px left border in the active thread colour.
 */
export type PopoverContentProps = Omit<ComponentProps<typeof SdkPopoverContent>, "className"> & {
  variant?: PopoverVariant;
  className?: string;
};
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

/*
 * The popover sounds its own opening and closing (W2): a trigger press
 * lifts it, a deliberate dismissal settles it. Hover opens and
 * background dismissals stay silent.
 */
export function Popover(props: PopoverProps) {
  const onOpenChange = useOpenSound({
    open: props.open,
    defaultOpen: props.defaultOpen,
    onOpenChange: props.onOpenChange as
      | ((open: boolean, details?: { reason?: string; canceled?: boolean }) => void)
      | undefined,
    openName: "popover.open",
    closeName: "popover.close",
  });
  return <SdkPopover {...props} onOpenChange={onOpenChange as PopoverProps["onOpenChange"]} />;
}

export function PopoverTrigger({ variant = "secondary", size = "md", className, render, ...props }: PopoverTriggerProps) {
  /* A render element owns its styling; never stack button classes on it (code#4). */
  return (
    <SdkPopoverTrigger
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className)}
    />
  );
}

export function PopoverContent({ variant = "plain", className, ...props }: PopoverContentProps) {
  return (
    <SdkPopoverContent
      {...props}
      className={cx(
        "w-72 max-w-(--available-width) rounded-xs border border-rule bg-paper-raised p-4 text-ink shadow-float outline-none transition-all duration-overlay ease-ink origin-(--transform-origin) data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
        variant === "note" ? "border-l-2 border-l-thread" : null,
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

export function PopoverClose({ variant = "quiet", size = "sm", className, render, ...props }: PopoverCloseProps) {
  return (
    <SdkPopoverClose
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className)}
    />
  );
}

export function PopoverArrow({ className, ...props }: PopoverArrowProps) {
  return <SdkPopoverArrow {...props} className={cx("size-2 rotate-45 bg-paper-raised", className)} />;
}
