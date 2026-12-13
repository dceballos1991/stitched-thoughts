"use client";

import { useState, type ComponentProps } from "react";
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
  DialogTrigger as SdkDialogTrigger,
  DialogViewport as SdkDialogViewport,
} from "@ui-sdk/react/dialog";
import type { ButtonSize, ButtonVariant } from "./button";
import { buttonClassName } from "./button";
import { Glyph, type GlyphName } from "./glyph";
import { cx } from "./cx";
import { useRegisterOverlayOpen } from "./overlay-open";
import { useSheetSound } from "./sound/use-sheet-sound";

export type DialogProps = ComponentProps<typeof SdkDialog>;
export type DialogBackdropProps = Omit<ComponentProps<typeof SdkDialogBackdrop>, "className"> & { className?: string };
export type DialogViewportProps = Omit<ComponentProps<typeof SdkDialogViewport>, "className"> & { className?: string };
export type DialogContentProps = Omit<ComponentProps<typeof SdkDialogContent>, "className"> & { className?: string };
export type DialogTitleProps = Omit<ComponentProps<typeof SdkDialogTitle>, "className"> & { className?: string };
export type DialogDescriptionProps = Omit<ComponentProps<typeof SdkDialogDescription>, "className"> & { className?: string };
export type DialogTriggerProps = Omit<ComponentProps<typeof SdkDialogTrigger>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  glyph?: GlyphName;
  className?: string;
};
export type DialogCloseProps = Omit<ComponentProps<typeof SdkDialogClose>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  glyph?: GlyphName;
  className?: string;
};

export function Dialog(props: DialogProps) {
  const [internalOpen, setInternalOpen] = useState<boolean>(props.defaultOpen ?? false);
  /* flows#3: while open, toasts offset so they never cover this sheet's title. */
  useRegisterOverlayOpen(props.open ?? internalOpen);
  const onOpenChange = useSheetSound({
    open: props.open,
    defaultOpen: props.defaultOpen,
    onOpenChange: (open, details) => {
      if (details?.canceled !== true) {
        setInternalOpen(open);
      }
      (props.onOpenChange as
        | ((open: boolean, details?: { reason?: string; canceled?: boolean }) => void)
        | undefined)?.(open, details);
    },
  });
  return <SdkDialog {...props} onOpenChange={onOpenChange as DialogProps["onOpenChange"]} />;
}

export function DialogTrigger({ variant = "secondary", size = "md", glyph, className, render, children, ...props }: DialogTriggerProps) {
  /* A render element owns its styling; never stack button classes on it (code#4). */
  const content =
    glyph !== undefined && !render && typeof children !== "function" ? (
      <>
        <Glyph name={glyph} className={variant === "moment" ? "text-seal" : undefined} />
        {children}
      </>
    ) : (
      children
    );
  return (
    <SdkDialogTrigger
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className, glyph !== undefined)}
    >
      {content}
    </SdkDialogTrigger>
  );
}

export function DialogBackdrop({ className, ...props }: DialogBackdropProps) {
  return (
    <SdkDialogBackdrop
      {...props}
      className={cx(
        "fixed inset-0 bg-scrim transition-opacity duration-overlay ease-ink data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function DialogViewport({ className, ...props }: DialogViewportProps) {
  return <SdkDialogViewport {...props} className={cx("fixed inset-0 flex items-center justify-center p-4", className)} />;
}

export function DialogContent({ className, ...props }: DialogContentProps) {
  return (
    <SdkDialogContent
      {...props}
      className={cx(
        "fixed inset-x-4 inset-y-4 z-50 m-auto flex h-fit sheet-frame w-auto max-w-sheet flex-col gap-4 overflow-y-auto rounded-xs border border-rule bg-paper-raised px-6 pt-6 pb-safe-6 text-ink shadow-sheet outline-none transition-opacity duration-overlay ease-ink data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function DialogTitle({ className, ...props }: DialogTitleProps) {
  return <SdkDialogTitle {...props} className={cx("font-serif text-title text-ink", className)} />;
}

export function DialogDescription({ className, ...props }: DialogDescriptionProps) {
  return (
    <SdkDialogDescription {...props} className={cx("font-mono text-ui text-ink-soft", className)} />
  );
}

export function DialogClose({ variant = "secondary", size = "md", glyph, className, render, children, ...props }: DialogCloseProps) {
  const content =
    glyph !== undefined && !render && typeof children !== "function" ? (
      <>
        <Glyph name={glyph} className={variant === "moment" ? "text-seal" : undefined} />
        {children}
      </>
    ) : (
      children
    );
  return (
    <SdkDialogClose
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className, glyph !== undefined)}
    >
      {content}
    </SdkDialogClose>
  );
}
