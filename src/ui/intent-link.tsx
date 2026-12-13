"use client";

import { useState, type ComponentProps } from "react";
import Link from "next/link";

export type IntentLinkProps = ComponentProps<typeof Link>;

/**
 * A link that prefetches on intent (perf-nav P5): left alone it keeps
 * the Next default, so viewport entry prefetches the shared shell;
 * the first hover, focus, pointerdown or touchstart upgrades to a
 * full prefetch of this link's own destination, so the press that
 * follows never starts the route fetch cold. A caller-pinned
 * `prefetch` prop always wins over the upgrade.
 */
export function IntentLink({
  prefetch,
  onMouseEnter,
  onFocus,
  onPointerDown,
  onTouchStart,
  ...props
}: IntentLinkProps) {
  const [intended, setIntended] = useState(false);
  const intend = () => setIntended(true);
  return (
    <Link
      {...props}
      prefetch={prefetch ?? (intended ? true : null)}
      onMouseEnter={(event) => {
        intend();
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        intend();
        onFocus?.(event);
      }}
      onPointerDown={(event) => {
        intend();
        onPointerDown?.(event);
      }}
      onTouchStart={(event) => {
        intend();
        onTouchStart?.(event);
      }}
    />
  );
}
