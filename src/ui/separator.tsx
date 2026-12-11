"use client";

import type { ComponentProps } from "react";
import { Separator as SdkSeparator } from "@ui-sdk/react/separator";
import { cx } from "./cx";

export type SeparatorProps = Omit<ComponentProps<typeof SdkSeparator>, "className"> & {
  className?: string;
};

export function Separator({ className, orientation = "horizontal", ...props }: SeparatorProps) {
  return (
    <SdkSeparator
      {...props}
      orientation={orientation}
      className={cx(orientation === "vertical" ? "w-px self-stretch bg-rule" : "h-px w-full bg-rule", className)}
    />
  );
}
