"use client";

import type { ComponentProps } from "react";
import { Textarea as SdkTextarea } from "@ui-sdk/react/textarea";
import { cx } from "./cx";

export type TextareaProps = Omit<ComponentProps<typeof SdkTextarea>, "className"> & {
  className?: string;
};

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <SdkTextarea
      {...props}
      className={cx(
        "w-full resize-y bg-transparent p-0 font-serif text-piece whitespace-pre-line text-ink outline-offset-3 placeholder:text-ink-faint placeholder:italic data-disabled:text-ink-faint",
        className,
      )}
    />
  );
}
