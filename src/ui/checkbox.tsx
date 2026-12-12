"use client";

import type { ComponentProps } from "react";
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

/* Themed wrapper over the UI SDK Checkbox (code#7): hairline box, ink fill
   when checked, check drawn at meta size. The label row around it owns
   the 44px touch target. */
export function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <SdkCheckbox
      {...props}
      className={cx(
        "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs border border-rule-strong bg-paper-raised text-paper transition-colors duration-calm ease-ink hover:border-ink data-checked:border-ink data-checked:bg-ink data-disabled:cursor-default data-disabled:opacity-60 data-indeterminate:border-ink data-indeterminate:bg-ink",
        className,
      )}
    />
  );
}

export function CheckboxIndicator({ className, children, ...props }: CheckboxIndicatorProps) {
  return (
    <SdkCheckboxIndicator
      {...props}
      className={cx("inline-flex items-center justify-center", className)}
    >
      {children ?? <Check className="size-4" strokeWidth={1.75} aria-hidden="true" />}
    </SdkCheckboxIndicator>
  );
}
