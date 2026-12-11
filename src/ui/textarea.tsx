"use client";

import type { ComponentProps } from "react";
import { Textarea as SdkTextarea } from "@ui-sdk/react/textarea";
import { cx } from "./cx";

export type TextareaProps = Omit<ComponentProps<typeof SdkTextarea>, "className"> & {
  className?: string;
  /** Grow with the content (field-sizing) instead of scrolling; minimum 3 lines. */
  autosize?: boolean;
};

/*
 * The borderless serif composer: no outline box on focus (design#15) — the
 * placeholder firms up a step instead. `autosize` grows from 3 lines up.
 */
export function Textarea({ autosize = false, rows, className, ...props }: TextareaProps) {
  return (
    <SdkTextarea
      {...props}
      rows={autosize ? (rows ?? 3) : rows}
      className={cx(
        "w-full bg-transparent p-0 font-serif text-piece whitespace-pre-line text-ink placeholder:text-ink-faint placeholder:italic focus:outline-none focus:placeholder:text-ink-soft data-disabled:text-ink-faint",
        autosize ? "field-sizing-content resize-none" : "resize-y",
        className,
      )}
    />
  );
}
