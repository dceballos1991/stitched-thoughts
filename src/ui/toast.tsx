"use client";

import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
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
        "pointer-events-auto relative flex flex-wrap items-center gap-x-3 gap-y-1 overflow-hidden rounded-xs border border-rule bg-paper-raised px-4 py-3 font-mono text-ui text-ink shadow-float transition-opacity duration-calm ease-ink select-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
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

export function ToastAction({ className, render, ...props }: ToastActionProps) {
  return (
    <SdkToastAction
      {...props}
      render={render}
      className={render ? className : buttonClassName("quiet", "sm", cx("shrink-0", className))}
    />
  );
}

export function ToastClose({ className, render, ...props }: ToastCloseProps) {
  return (
    <SdkToastClose
      {...props}
      render={render}
      className={render ? className : buttonClassName("quiet", "sm", cx("shrink-0", className))}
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
 * spool count a publish toast refers to). While any dialog or drawer
 * is open the same bottom placement keeps them above the scrim and
 * clear of its title. An explicit `side` keeps the old centred
 * placement.
 */
export function ToastRegion({ className, side, align, children, ...props }: ToastRegionProps) {
  const wide = useMediaQuery(WIDE_MEDIA_QUERY);
  const responsive = side === undefined;
  const resolvedSide = side ?? "bottom";
  const placement = !responsive
    ? cx(
        "left-1/2 w-full max-w-sm -translate-x-1/2",
        resolvedSide === "top" ? "top-4" : "bottom-4",
      )
    : wide
      ? "bottom-4 right-4 w-full max-w-72"
      : // Phone placement (UXME-29): bottom-centre with a gutter, capped
        // at the column width; overlay-open keeps the same spot above
        // the scrim, so `overlayOpen` no longer changes geometry.
        "bottom-4 left-1/2 w-full max-w-column -translate-x-1/2 px-4";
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
