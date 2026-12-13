"use client";

import type { ComponentProps } from "react";
import {
  HoverCard as SdkHoverCard,
  HoverCardArrow as SdkHoverCardArrow,
  HoverCardContent as SdkHoverCardContent,
  HoverCardTrigger as SdkHoverCardTrigger,
} from "@ui-sdk/react/hover-card";
import { cx } from "./cx";

export type HoverCardProps = ComponentProps<typeof SdkHoverCard>;
export type HoverCardTriggerProps = Omit<ComponentProps<typeof SdkHoverCardTrigger>, "className"> & {
  className?: string;
};
export type HoverCardContentProps = Omit<ComponentProps<typeof SdkHoverCardContent>, "className"> & {
  className?: string;
};
export type HoverCardArrowProps = Omit<ComponentProps<typeof SdkHoverCardArrow>, "className"> & {
  className?: string;
};

export function HoverCard(props: HoverCardProps) {
  return <SdkHoverCard {...props} />;
}

export function HoverCardTrigger({ className, ...props }: HoverCardTriggerProps) {
  return (
    <SdkHoverCardTrigger
      {...props}
      className={cx(
        "cursor-pointer text-ink underline decoration-1 decoration-rule-strong underline-offset-4 transition-colors duration-quick ease-ink hover:decoration-ink hover:decoration-2 active:decoration-ink active:decoration-2",
        className,
      )}
    />
  );
}

export function HoverCardContent({ className, ...props }: HoverCardContentProps) {
  return (
    <SdkHoverCardContent
      {...props}
      className={cx(
        "w-72 max-w-(--available-width) rounded-xs border border-rule border-l-2 border-l-thread bg-paper-raised p-4 text-ink shadow-float outline-none transition-all duration-overlay ease-ink origin-(--transform-origin) data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function HoverCardArrow({ className, ...props }: HoverCardArrowProps) {
  return <SdkHoverCardArrow {...props} className={cx("size-2 rotate-45 bg-paper-raised", className)} />;
}
