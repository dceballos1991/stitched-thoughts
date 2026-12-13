"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/**
 * Mounts below-fold machinery after first paint (perf-nav F8): the
 * placeholder stands in the same place until the content approaches
 * the viewport, the browser goes idle, or `when` asks for it at once
 * (an add-hash/new-hash/?next landing, a strand start). The thread's
 * writing above never waits on the composer below it.
 */
export function DeferredMount({
  when = false,
  placeholder,
  children,
}: {
  when?: boolean;
  placeholder: ReactNode;
  children: ReactNode;
}): ReactNode {
  const [mounted, setMounted] = useState(when);
  const anchorRef = useRef<HTMLDivElement>(null);

  /* `when` asks at once (a hash landing, a strand start): adjusting
     during render, the codebase pattern, mounts it this commit. */
  if (when && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (mounted) {
      return;
    }
    let observer: IntersectionObserver | null = null;
    const anchor = anchorRef.current;
    if (anchor !== null && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setMounted(true);
          }
        },
        { rootMargin: "600px" },
      );
      observer.observe(anchor);
    }
    const idleWindow = window as IdleWindow;
    let idleHandle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (typeof idleWindow.requestIdleCallback === "function") {
      idleHandle = idleWindow.requestIdleCallback(() => setMounted(true), { timeout: 300 });
    } else {
      timer = setTimeout(() => setMounted(true), 0);
    }
    return () => {
      observer?.disconnect();
      if (idleHandle !== undefined && typeof idleWindow.cancelIdleCallback === "function") {
        idleWindow.cancelIdleCallback(idleHandle);
      }
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    };
  }, [mounted]);

  if (mounted) {
    return <>{children}</>;
  }
  return (
    <div ref={anchorRef} data-deferred-mount="">
      {placeholder}
    </div>
  );
}
