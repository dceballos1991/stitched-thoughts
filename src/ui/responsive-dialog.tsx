"use client";

import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  type DialogCloseProps,
  type DialogContentProps,
  type DialogDescriptionProps,
  type DialogTitleProps,
  type DialogTriggerProps,
} from "./dialog";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  DrawerDescription,
  DrawerTrigger,
} from "./drawer";
import { useIsNarrow } from "./media-query";

/*
 * One API, two presentations (code#15 / flows#15): a centred Dialog on wide
 * screens, the bottom Drawer when narrow (phone width or coarse pointer).
 * Content includes its backdrop; on narrow it also carries the drawer handle.
 * Prefer controlled `open`/`onOpenChange` — switching presentations remounts
 * the sheet, so uncontrolled state does not carry across the breakpoint.
 */
export type ResponsiveDialogProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  dismissible?: boolean;
  closeOnOutsidePress?: boolean;
  modal?: boolean | "trap-focus";
  children?: ReactNode;
};

export type ResponsiveDialogTriggerProps = Omit<DialogTriggerProps, "controller">;
export type ResponsiveDialogContentProps = Omit<DialogContentProps, "children" | "render" | "style"> & {
  children?: ReactNode;
  style?: CSSProperties;
};
export type ResponsiveDialogTitleProps = DialogTitleProps;
export type ResponsiveDialogDescriptionProps = DialogDescriptionProps;
export type ResponsiveDialogCloseProps = DialogCloseProps;

const ResponsiveContext = createContext<{ narrow: boolean }>({ narrow: false });

function useNarrow(): boolean {
  return useContext(ResponsiveContext).narrow;
}

export function ResponsiveDialog({ children, ...props }: ResponsiveDialogProps) {
  const narrow = useIsNarrow();
  return (
    <ResponsiveContext.Provider value={{ narrow }}>
      {narrow ? <Drawer {...props}>{children}</Drawer> : <Dialog {...props}>{children}</Dialog>}
    </ResponsiveContext.Provider>
  );
}

export function ResponsiveDialogTrigger(props: ResponsiveDialogTriggerProps) {
  const narrow = useNarrow();
  return narrow ? <DrawerTrigger {...props} /> : <DialogTrigger {...props} />;
}

/*
 * Narrow drawers open with focus on the first field or control, never the
 * resize handle (a11y#12): the handle is out of the tab order (pointer and
 * programmatic focus still work) and initialFocus names the first control.
 */
const FIRST_CONTROL_SELECTOR =
  'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]):not([data-slot="drawer-handle"]), [tabindex="0"]:not([data-slot="drawer-handle"])';

export function ResponsiveDialogContent({ children, ...props }: ResponsiveDialogContentProps) {
  const narrow = useNarrow();
  if (narrow) {
    return (
      <>
        <DrawerBackdrop />
        <DrawerContent {...props} initialFocus={props.initialFocus ?? FIRST_CONTROL_SELECTOR}>
          <DrawerHandle tabIndex={-1} aria-label="resize sheet" />
          {children}
        </DrawerContent>
      </>
    );
  }
  return (
    <>
      <DialogBackdrop />
      <DialogContent {...props}>{children}</DialogContent>
    </>
  );
}

export function ResponsiveDialogTitle(props: ResponsiveDialogTitleProps) {
  const narrow = useNarrow();
  return narrow ? <DrawerTitle {...props} /> : <DialogTitle {...props} />;
}

export function ResponsiveDialogDescription(props: ResponsiveDialogDescriptionProps) {
  const narrow = useNarrow();
  return narrow ? <DrawerDescription {...props} /> : <DialogDescription {...props} />;
}

export function ResponsiveDialogClose(props: ResponsiveDialogCloseProps) {
  const narrow = useNarrow();
  return narrow ? <DrawerClose {...props} /> : <DialogClose {...props} />;
}
