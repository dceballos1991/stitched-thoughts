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

export function ToastRegion({ className, side = "top", children, ...props }: ToastRegionProps) {
  return (
    <SdkToastRegion
      {...props}
      side={side}
      className={cx(
        "pointer-events-none fixed left-1/2 z-50 w-full max-w-sm -translate-x-1/2",
        side === "top" ? "top-4" : "bottom-4",
        className,
      )}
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

/* Toasts sit at the top so they never cover the composer, its status
   line, or the hand-mark offer at the foot of a thread (a11y#24). */
export function Toaster({ toaster: toasterProp, className, side = "top", align = "center", children, ...props }: ToasterProps) {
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
