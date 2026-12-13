"use client";

import { useState, type ComponentProps } from "react";
import {
  Drawer as SdkDrawer,
  DrawerBackdrop as SdkDrawerBackdrop,
  DrawerClose as SdkDrawerClose,
  DrawerContent as SdkDrawerContent,
  DrawerDescription as SdkDrawerDescription,
  DrawerHandle as SdkDrawerHandle,
  DrawerTitle as SdkDrawerTitle,
  DrawerTrigger as SdkDrawerTrigger,
} from "@ui-sdk/react/drawer";
import type { ButtonSize, ButtonVariant } from "./button";
import { buttonClassName } from "./button";
import { Glyph, type GlyphName } from "./glyph";
import { cx } from "./cx";
import { useRegisterOverlayOpen } from "./overlay-open";
import { useSheetSound } from "./sound/use-sheet-sound";

export type DrawerProps = ComponentProps<typeof SdkDrawer>;
export type DrawerBackdropProps = Omit<ComponentProps<typeof SdkDrawerBackdrop>, "className"> & { className?: string };
export type DrawerContentProps = Omit<ComponentProps<typeof SdkDrawerContent>, "className"> & { className?: string };
export type DrawerTitleProps = Omit<ComponentProps<typeof SdkDrawerTitle>, "className"> & { className?: string };
export type DrawerDescriptionProps = Omit<ComponentProps<typeof SdkDrawerDescription>, "className"> & { className?: string };
export type DrawerHandleProps = Omit<ComponentProps<typeof SdkDrawerHandle>, "className"> & { className?: string };
export type DrawerTriggerProps = Omit<ComponentProps<typeof SdkDrawerTrigger>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  glyph?: GlyphName;
  className?: string;
};
export type DrawerCloseProps = Omit<ComponentProps<typeof SdkDrawerClose>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  glyph?: GlyphName;
  className?: string;
};

export function Drawer(props: DrawerProps) {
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
  return <SdkDrawer {...props} onOpenChange={onOpenChange as DrawerProps["onOpenChange"]} />;
}

export function DrawerTrigger({ variant = "secondary", size = "md", glyph, className, render, children, ...props }: DrawerTriggerProps) {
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
    <SdkDrawerTrigger
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className, glyph !== undefined)}
    >
      {content}
    </SdkDrawerTrigger>
  );
}

export function DrawerBackdrop({ className, ...props }: DrawerBackdropProps) {
  return (
    <SdkDrawerBackdrop
      {...props}
      className={cx(
        "fixed inset-0 bg-scrim transition-opacity duration-overlay ease-ink data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function DrawerContent({ className, ...props }: DrawerContentProps) {
  return (
    <SdkDrawerContent
      {...props}
      className={cx(
        "relative z-50 mx-auto flex h-fit sheet-frame w-full max-w-sheet flex-col gap-4 overflow-x-hidden overflow-y-auto rounded-xs border border-rule bg-paper-raised px-6 pt-3 pb-safe-6 text-ink shadow-float outline-none transition-opacity duration-overlay ease-ink data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

export function DrawerHandle({ className, ...props }: DrawerHandleProps) {
  return (
    <SdkDrawerHandle
      {...props}
      className={cx("mx-auto block h-1.5 w-12 cursor-pointer rounded-full bg-rule-strong", className)}
    />
  );
}

export function DrawerTitle({ className, ...props }: DrawerTitleProps) {
  return <SdkDrawerTitle {...props} className={cx("font-serif text-title text-ink", className)} />;
}

export function DrawerDescription({ className, ...props }: DrawerDescriptionProps) {
  return (
    <SdkDrawerDescription {...props} className={cx("font-mono text-ui text-ink-soft", className)} />
  );
}

export function DrawerClose({ variant = "secondary", size = "md", glyph, className, render, children, ...props }: DrawerCloseProps) {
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
    <SdkDrawerClose
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className, glyph !== undefined)}
    >
      {content}
    </SdkDrawerClose>
  );
}
