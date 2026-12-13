"use client";

// Gentle settle-on-scroll for the about walkthrough: a section rises a
// breath and firms in as it reaches the reader, over the calm token
// durations. Content without script stands fully visible; the hidden
// start applies only after mount, so nothing below the fold flashes.
// Under reduced motion every part is still: the global rule zeroes
// the transition and the motion-reduce classes drop the offset.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@/ui";

export function Reveal({ children, className }: { children: ReactNode; className?: string }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    queueMicrotask(() => setMounted(true));
    const el = ref.current;
    if (el === null || typeof IntersectionObserver === "undefined") {
      queueMicrotask(() => setSeen(true));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const waiting = mounted && !seen;
  return (
    <div
      ref={ref}
      className={cx(
        "transition duration-slow ease-ink motion-reduce:transition-none",
        waiting ? "translate-y-2 opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100" : "translate-y-0 opacity-100",
        className,
      )}
    >
      {children}
    </div>
  );
}
