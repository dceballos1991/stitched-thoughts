import type { ComponentProps } from "react";
import { cx } from "./cx";

export type SheetProps = ComponentProps<"div"> & {
  float?: boolean;
};

export function Sheet({ float = false, className, ...props }: SheetProps) {
  return (
    <div
      {...props}
      className={cx(
        "rounded-xs border border-rule bg-paper-raised text-ink",
        float ? "shadow-float" : "shadow-sheet",
        className,
      )}
    />
  );
}
