"use client";

import type { ComponentProps, ReactNode } from "react";
import { Check } from "lucide-react";
import {
  Checkbox as SdkCheckbox,
  CheckboxIndicator as SdkCheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { cx } from "./cx";

export type CheckboxProps = Omit<ComponentProps<typeof SdkCheckbox>, "className"> & {
  className?: string;
};
export type CheckboxIndicatorProps = Omit<
  ComponentProps<typeof SdkCheckboxIndicator>,
  "className"
> & { className?: string };

/*
 * Themed over the SDK checkbox (code#7): a small ink square on the sunken
 * paper, filling ink with a paper check while checked. The indicator
 * mounts only while checked (or indeterminate), so the glyph is the
 * caller's or the default check.
 */
export function Checkbox({ className, children, ...props }: CheckboxProps) {
  return (
    <SdkCheckbox
      {...props}
      className={cx(
        "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-rule-strong bg-paper-sunken text-paper transition-colors duration-quick ease-ink select-none hover:border-ink active:border-ink data-checked:border-ink data-checked:bg-ink data-disabled:cursor-not-allowed data-disabled:text-ink-faint data-indeterminate:border-ink data-indeterminate:bg-ink",
        className,
      )}
    >
      {children}
    </SdkCheckbox>
  );
}

export function CheckboxIndicator({
  className,
  children,
  ...props
}: CheckboxIndicatorProps & { children?: ReactNode }) {
  return (
    <SdkCheckboxIndicator
      {...props}
      className={cx("inline-flex items-center justify-center", className)}
    >
      {children ?? <Check className="size-3" strokeWidth={2} aria-hidden="true" />}
    </SdkCheckboxIndicator>
  );
}
