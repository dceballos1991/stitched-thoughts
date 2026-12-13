"use client";

import type { ComponentProps } from "react";
import {
  Select as SdkSelect,
  SelectContent as SdkSelectContent,
  SelectGroup as SdkSelectGroup,
  SelectGroupLabel as SdkSelectGroupLabel,
  SelectItem as SdkSelectItem,
  SelectItemIndicator as SdkSelectItemIndicator,
  SelectSeparator as SdkSelectSeparator,
  SelectTrigger as SdkSelectTrigger,
  SelectValue as SdkSelectValue,
  type SelectProps as SdkSelectProps,
} from "@ui-sdk/react/select";
import { cx } from "./cx";

/** Single-value select props (the kit's one-select-at-a-time shape). */
export type SelectProps = SdkSelectProps<string, false>;
export type SelectTriggerProps = Omit<ComponentProps<typeof SdkSelectTrigger>, "className"> & { className?: string };
export type SelectValueProps = Omit<ComponentProps<typeof SdkSelectValue>, "className"> & { className?: string };
export type SelectContentProps = Omit<ComponentProps<typeof SdkSelectContent>, "className"> & { className?: string };
export type SelectItemProps = Omit<ComponentProps<typeof SdkSelectItem>, "className"> & { className?: string };
export type SelectItemIndicatorProps = Omit<ComponentProps<typeof SdkSelectItemIndicator>, "className"> & {
  className?: string;
};
export type SelectSeparatorProps = Omit<ComponentProps<typeof SdkSelectSeparator>, "className"> & { className?: string };
export type SelectGroupProps = Omit<ComponentProps<typeof SdkSelectGroup>, "className"> & { className?: string };
export type SelectGroupLabelProps = Omit<ComponentProps<typeof SdkSelectGroupLabel>, "className"> & { className?: string };

/** The select root: value state and popup behaviour from the UI SDK, unstyled. */
export function Select(props: SelectProps) {
  return <SdkSelect {...props} />;
}

export function SelectTrigger({ className, ...props }: SelectTriggerProps) {
  return (
    <SdkSelectTrigger
      {...props}
      className={cx(
        "inline-flex h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xs border border-rule bg-paper-sunken px-3 font-mono text-ui text-ink transition-colors duration-quick ease-ink hover:border-rule-strong active:border-ink focus:border-ink focus:outline-none data-disabled:text-ink-faint",
        className,
      )}
    />
  );
}

export function SelectValue({ className, ...props }: SelectValueProps) {
  return (
    <SdkSelectValue
      {...props}
      className={cx("truncate data-placeholder:text-ink-faint", className)}
    />
  );
}

export function SelectContent({ className, ...props }: SelectContentProps) {
  return (
    <SdkSelectContent
      {...props}
      className={cx(
        "z-50 max-h-80 w-(--anchor-width) min-w-48 max-w-(--available-width) overflow-y-auto rounded-xs border border-rule bg-paper-raised p-1 text-ink shadow-float outline-none transition-all duration-overlay ease-ink origin-(--transform-origin) data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function SelectItem({ className, ...props }: SelectItemProps) {
  return (
    <SdkSelectItem
      {...props}
      className={cx(
        "flex min-h-9 cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 font-mono text-ui text-ink outline-none transition-colors duration-quick ease-ink pointer-coarse:min-h-11 active:bg-ink-wash data-highlighted:bg-ink-wash data-selected:bg-ink-wash data-disabled:text-ink-faint data-disabled:opacity-60",
        className,
      )}
    />
  );
}

export function SelectItemIndicator({ className, ...props }: SelectItemIndicatorProps) {
  return (
    <SdkSelectItemIndicator
      {...props}
      className={cx("ml-auto inline-flex size-4 shrink-0 items-center justify-center text-ink", className)}
    />
  );
}

export function SelectSeparator({ className, ...props }: SelectSeparatorProps) {
  return <SdkSelectSeparator {...props} className={cx("mx-2 my-1 h-px bg-rule", className)} />;
}

export function SelectGroup({ className, ...props }: SelectGroupProps) {
  return <SdkSelectGroup {...props} className={cx("flex flex-col py-1", className)} />;
}

export function SelectGroupLabel({ className, ...props }: SelectGroupLabelProps) {
  return (
    <SdkSelectGroupLabel
      {...props}
      className={cx("px-2 pt-2 pb-1 font-mono text-micro tracking-wider text-ink-faint uppercase", className)}
    />
  );
}
