"use client";

import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import {
  Toast as SdkToast,
  ToastAction as SdkToastAction,
  ToastClose as SdkToastClose,
  ToastDescription as SdkToastDescription,
  ToastProgress as SdkToastProgress,
  ToastRegion as SdkToastRegion,
  ToastTitle as SdkToastTitle,
  createToaster,
  toast as globalToast,
  type ToastRegionProps as SdkToastRegionProps,
  type Toaster as SdkToaster,
} from "@ui-sdk/react/toast";
import { buttonClassName } from "./button";
import { cx } from "./cx";
import { useOverlayOpen } from "./overlay-open";
import { WIDE_MEDIA_QUERY, useMediaQuery } from "./media-query";

export { createToaster, globalToast as toast };
export type ToasterApi = SdkToaster<ReactNode>;

export type ToastProps = Omit<ComponentProps<typeof SdkToast>, "className"> & { className?: string };
export type ToastTitleProps = Omit<ComponentProps<typeof SdkToastTitle>, "className"> & { className?: string };
export type ToastDescriptionProps = Omit<ComponentProps<typeof SdkToastDescription>, "className"> & {
  className?: string;
};
export type ToastActionProps = Omit<ComponentProps<typeof SdkToastAction>, "className"> & { className?: string };
export type ToastCloseProps = Omit<ComponentProps<typeof SdkToastClose>, "className"> & { className?: string };
export type ToastProgressProps = Omit<ComponentProps<typeof SdkToastProgress>, "className"> & {
  className?: string;
};
export type ToastRegionProps = Omit<SdkToastRegionProps, "className"> & { className?: string };
export type ToasterProps = Omit<ToastRegionProps, "toaster" | "children"> & {
  toaster?: ToasterApi;
  children?: ReactNode;
};

export function Toast({ className, ...props }: ToastProps) {
  return (
    <SdkToast
      {...props}
      className={cx(
        "pointer-events-auto relative flex flex-wrap items-start gap-x-3 gap-y-2 overflow-hidden rounded-xs border border-rule bg-paper-raised px-4 py-3 font-mono text-ui text-ink shadow-float transition-opacity duration-calm ease-ink select-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function ToastTitle({ className, ...props }: ToastTitleProps) {
  return <SdkToastTitle {...props} className={cx("min-w-0 flex-1 text-ui text-ink", className)} />;
}

export function ToastDescription({ className, ...props }: ToastDescriptionProps) {
  return (
    <SdkToastDescription
      {...props}
      className={cx("order-1 basis-full font-mono text-meta text-ink-faint", className)}
    />
  );
}

/* Toast controls keep a 24px visual box so a one-line toast stays one
   line tall; the ::after extends the hit area to 44px on touch. */
export function ToastAction({ className, render, ...props }: ToastActionProps) {
  return (
    <SdkToastAction
      {...props}
      render={render}
      className={render ? className : buttonClassName("quiet", "sm", cx("relative h-6 shrink-0 px-2 pointer-coarse:h-6 after:absolute after:-inset-x-1 after:-inset-y-2.5", className))}
    />
  );
}

export function ToastClose({ className, render, ...props }: ToastCloseProps) {
  return (
    <SdkToastClose
      {...props}
      render={render}
      className={render ? className : buttonClassName("quiet", "sm", cx("relative h-6 shrink-0 px-2 pointer-coarse:h-6 after:absolute after:-inset-x-1 after:-inset-y-2.5 no-underline", className))}
    />
  );
}

export function ToastProgress({ className, ...props }: ToastProgressProps) {
  return (
    <SdkToastProgress
      {...props}
      className={cx("absolute bottom-0 left-0 h-0.5 w-full origin-left animate-toast-progress bg-rule-strong", className)}
    />
  );
}

/*
 * Placement (flows#3, UXME-29): at the wide breakpoint toasts sit
 * bottom-right, outside the centred column, so they never cover the
 * composer or dialogs; below wide they sit bottom-centre above the
 * safe area instead of as a top banner over the header (and over the
 * spool count a publish toast refers to). An explicit `side` keeps
 * the old centred placement.
 *
 * While a sheet is open below the wide breakpoint the region lifts
 * above the sheet's top edge (audit G2: toasts never cover an open
 * sheet's actions). The lift measures the open `[role="dialog"]` and
 * rides the `--toast-lift` variable on the root element, the same
 * setProperty pattern the garden ground band uses; `toast-lift`
 * falls back to the safe-area bottom when no sheet is open.
 */
export function ToastRegion({ className, side, align, children, ...props }: ToastRegionProps) {
  const wide = useMediaQuery(WIDE_MEDIA_QUERY);
  const responsive = side === undefined;
  const resolvedSide = side ?? "bottom";
  const overlayOpen = useOverlayOpen();

  useEffect(() => {
    if (!responsive || wide || !overlayOpen) {
      return;
    }
    const root = document.documentElement;
    let frame = 0;
    let observed: HTMLElement | null = null;
    let observer: ResizeObserver | null = null;
    const apply = () => {
      const found: HTMLElement[] = [];
      document
        .querySelectorAll<HTMLElement>('[role="dialog"], [data-slot="dialog-content"], [data-slot="drawer-content"]')
        .forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.width > 0) {
          found.push(el);
        }
      });
      const sheet = found[found.length - 1] ?? null;
      if (sheet === null) {
        return;
      }
      const rect = sheet.getBoundingClientRect();
      /* Above the sheet's top edge, but never so high the toast
         itself leaves the viewport when the sheet fills it: the
         toast then overlaps the sheet's top instead of its actions. */
      const lift = Math.min(
        Math.max(0, window.innerHeight - rect.top) + 12,
        Math.max(0, window.innerHeight - 72),
      );
      root.style.setProperty("--toast-lift", `${lift}px`);
      if (observed !== sheet && typeof ResizeObserver !== "undefined") {
        observer?.disconnect();
        observer = new ResizeObserver(() => apply());
        observer.observe(sheet);
        observed = sheet;
      }
    };
    apply();
    frame = window.requestAnimationFrame(apply);
    /* The sheet animates in (transform), which ResizeObserver cannot
       see: re-measure once the opening animation has settled, and on
       visual-viewport changes (keyboard) too. */
    const settle = window.setTimeout(() => apply(), 400);
    window.addEventListener("resize", apply);
    window.visualViewport?.addEventListener("resize", apply);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.removeEventListener("resize", apply);
      window.visualViewport?.removeEventListener("resize", apply);
      observer?.disconnect();
      root.style.removeProperty("--toast-lift");
    };
  }, [responsive, wide, overlayOpen]);

  const placement = !responsive
    ? cx(
        "left-1/2 w-max max-w-80 -translate-x-1/2",
        resolvedSide === "top" ? "top-4" : "toast-lift",
      )
    : wide
      ? "toast-lift right-4 w-max max-w-80"
      : // Phone placement (UXME-29): bottom-centre with a gutter, capped
        // at the column width; lifted above any open sheet (G2 above).
        "toast-lift left-1/2 w-max max-w-88 -translate-x-1/2 px-4";
  return (
    <SdkToastRegion
      {...props}
      side={resolvedSide}
      align={align ?? (responsive ? (wide ? "end" : "center") : undefined)}
      className={cx("pointer-events-none fixed z-50", placement, className)}
    >
      {children ??
        (() => (
          <Toast>
            <ToastTitle />
            <ToastDescription />
            <ToastAction />
            <ToastClose aria-label="dismiss">×</ToastClose>
            <ToastProgress />
          </Toast>
        ))}
    </SdkToastRegion>
  );
}

const ToastContext = createContext<ToasterApi | null>(null);

/* Default placement is responsive (flows#3, see ToastRegion); an
   explicit side/align keeps the centred placement on that side. */
export function Toaster({ toaster: toasterProp, className, side, align, children, ...props }: ToasterProps) {
  const [queue] = useState<ToasterApi>(() => toasterProp ?? createToaster());
  return (
    <ToastContext.Provider value={queue}>
      <ToastRegion {...props} toaster={queue} side={side} align={align} className={className} />
      {children}
    </ToastContext.Provider>
  );
}

export const ToastProvider = Toaster;

/*
 * No silent fallback (code#1): without a <Toaster> above, toasts fired on the
 * SDK global queue have no mounted region and vanish. Throw in development so
 * the miswiring is loud where it is introduced; elsewhere, log and keep the
 * global queue rather than crash the tree.
 */
export function useToast(): ToasterApi {
  const toaster = useContext(ToastContext);
  if (toaster) {
    return toaster;
  }
  if (process.env.NODE_ENV === "development") {
    throw new Error(
      "useToast() has no <Toaster> above it. Wrap the app tree in <Toaster>...</Toaster> so toasts mount in a region instead of vanishing.",
    );
  }
  console.error("useToast() has no <Toaster> above it; falling back to the global toast queue.");
  return globalToast;
}
