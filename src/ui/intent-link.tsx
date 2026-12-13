"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export type IntentLinkProps = ComponentProps<typeof Link>;

/**
 * Idle full-prefetch budget (w5-perf, McMaster-style warming): thread
 * links actually on screen are fully prefetched — route code plus the
 * RSC payload — once the browser goes idle, but only the first few per
 * session, so a long feed never prefetches the whole corpus. Explicit
 * intent (hover, focus, press) is never budgeted.
 */
const MAX_IDLE_PREFETCHES = 6;
let idlePrefetches = 0;

/** The link's destination as a router path, or null when it cannot be
 * resolved to an internal path (external URL, empty). */
function hrefPath(href: IntentLinkProps["href"]): string | null {
  if (typeof href === "string") {
    return href.startsWith("/") ? href : null;
  }
  const pathname = href.pathname ?? "";
  if (!pathname.startsWith("/")) {
    return null;
  }
  let search = "";
  if (typeof href.query === "string") {
    search = href.query === "" ? "" : `?${href.query.replace(/^\?/, "")}`;
  } else if (href.query !== undefined && href.query !== null) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(href.query)) {
      if (Array.isArray(value)) {
        for (const entry of value) {
          params.append(key, String(entry));
        }
      } else if (value !== undefined) {
        params.set(key, String(value));
      }
    }
    const query = params.toString();
    search = query === "" ? "" : `?${query}`;
  }
  const hash =
    typeof href.hash !== "string" || href.hash === ""
      ? ""
      : href.hash.startsWith("#")
        ? href.hash
        : `#${href.hash}`;
  return `${pathname}${search}${hash}`;
}

/**
 * A link that prefetches on intent (perf-nav P5, w5-perf hardening):
 * left alone it keeps the Next default, so viewport entry prefetches
 * the shared shell. Three upgrades, in intent order:
 *
 * - Visible + idle: once the link is on screen and the browser idles,
 *   the destination is fully prefetched (route chunk + payload),
 *   capped per session (see MAX_IDLE_PREFETCHES). This is the warm-up
 *   that makes a later tap a cache hit instead of a fetch.
 * - Hover/focus/pointerdown/touchstart: `router.prefetch` fires
 *   synchronously in the event tick — no render round-trip — so on
 *   touch (no hover dwell) the press that follows joins a fetch that
 *   is already running instead of starting one cold at click time.
 * - The `prefetch` prop also upgrades to `true` on intent, as before.
 *
 * A caller-pinned `prefetch` prop always wins: pinned links are left
 * entirely to Next's own handling.
 */
/**
 * The app router when there is one. Isolated mounts and test doubles
 * may render links with no router (or a partial mock) mounted; the
 * link must still navigate, just without the synchronous prefetch.
 */
function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

export function IntentLink({
  prefetch,
  href,
  onMouseEnter,
  onFocus,
  onPointerDown,
  onTouchStart,
  ...props
}: IntentLinkProps) {
  const router = useOptionalRouter();
  const [intended, setIntended] = useState(false);
  const anchorRef = useRef<HTMLAnchorElement | null>(null);
  const pinned = prefetch !== undefined && prefetch !== null;
  const target = hrefPath(href);

  const prefetchTo = useCallback(
    (path: string) => {
      try {
        /* `kind: "full"` (w5-perf): with partial prefetching the
           default `router.prefetch` fetches only the shared App
           Shell — the per-link payload (this thread's route segment)
           needs the full kind, matching `<Link prefetch={true}>`
           without waiting for the prop-upgrade render. */
        router?.prefetch?.(path, { kind: "full" });
      } catch {
        // No usable router: the prop upgrade below is still handed to
        // Link, which handles what it can.
      }
    },
    [router],
  );

  const intend = () => {
    setIntended(true);
    if (!pinned && target !== null) {
      prefetchTo(target);
    }
  };

  /* Visible + idle full prefetch, capped per session. The idle
     callback is cancelled when the link leaves the screen or the
     component unmounts, so scrolling past never fires stale warms. */
  useEffect(() => {
    if (pinned || intended || target === null) {
      return;
    }
    const element = anchorRef.current;
    if (element === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    let idleHandle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelIdle = () => {
      if (idleHandle !== undefined && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleHandle);
      }
      idleHandle = undefined;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) {
          cancelIdle();
          return;
        }
        cancelIdle();
        const fire = () => {
          if (idlePrefetches >= MAX_IDLE_PREFETCHES) {
            return;
          }
          idlePrefetches += 1;
          prefetchTo(target);
        };
        if (typeof window.requestIdleCallback === "function") {
          idleHandle = window.requestIdleCallback(fire, { timeout: 2000 });
        } else {
          timer = setTimeout(fire, 600);
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelIdle();
    };
  }, [pinned, intended, target, prefetchTo]);

  return (
    <Link
      ref={anchorRef}
      {...props}
      href={href}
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
