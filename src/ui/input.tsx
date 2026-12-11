"use client";

import type { ComponentProps } from "react";
import {
  Input as SdkInput,
  InputClear as SdkInputClear,
  InputGroup as SdkInputGroup,
} from "@ui-sdk/react/input";
import { cx } from "./cx";

export type InputProps = Omit<ComponentProps<typeof SdkInput>, "className"> & { className?: string };
export type InputGroupProps = Omit<ComponentProps<typeof SdkInputGroup>, "className"> & { className?: string };
export type InputClearProps = Omit<ComponentProps<typeof SdkInputClear>, "className"> & { className?: string };

export function Input({ className, ...props }: InputProps) {
  return (
    <SdkInput
      {...props}
      className={cx(
        "h-11 w-full rounded-xs border border-rule bg-paper-sunken px-3 font-mono text-ui text-ink transition-colors duration-calm ease-ink outline-offset-3 placeholder:text-ink-faint hover:border-rule-strong focus:border-rule-strong aria-invalid:border-danger data-disabled:bg-transparent data-disabled:text-ink-faint",
        className,
      )}
    />
  );
}

export function InputGroup({ className, ...props }: InputGroupProps) {
  return (
    <SdkInputGroup
      {...props}
      className={cx(
        "flex h-11 w-full items-center gap-2 rounded-xs border border-rule bg-paper-sunken px-3 transition-colors duration-calm ease-ink hover:border-rule-strong data-disabled:opacity-60",
        className,
      )}
    />
  );
}

export function InputClear({ className, ...props }: InputClearProps) {
  return (
    <SdkInputClear
      {...props}
      className={cx(
        "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-xs text-ink-faint transition-colors duration-calm ease-ink hover:bg-ink-ghost hover:text-ink",
        className,
      )}
    />
  );
}
