"use client";

import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { Button } from "./button";
import { cx } from "./cx";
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

const ResponsiveContext = createContext<{
  narrow: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>({ narrow: false });

function useNarrow(): boolean {
  return useContext(ResponsiveContext).narrow;
}

export function ResponsiveDialog({ children, ...props }: ResponsiveDialogProps) {
  const narrow = useIsNarrow();
  return (
    <ResponsiveContext.Provider value={{ narrow, open: props.open, onOpenChange: props.onOpenChange }}>
      {narrow ? <Drawer {...props}>{children}</Drawer> : <Dialog {...props}>{children}</Dialog>}
    </ResponsiveContext.Provider>
  );
}

/*
 * Trigger (ui1 bug 4a): the SDK drawer trigger's press handling ignored
 * mouse clicks at narrow widths and answered taps racily, so a sheet
 * that could not be opened by mouse had to be tapped, sometimes twice.
 * Every feature sheet is controlled (`open` + `onOpenChange` on the
 * root), so there the trigger is a plain themed button whose click
 * asks the root to open — one click, one open, at every width and
 * pointer. Uncontrolled sheets keep the SDK trigger untouched.
 */
export function ResponsiveDialogTrigger({
  variant = "secondary",
  size = "md",
  className,
  render,
  disabled,
  onClick,
  style,
  children,
  ...rest
}: ResponsiveDialogTriggerProps) {
  const narrow = useNarrow();
  const { open, onOpenChange } = useContext(ResponsiveContext);
  if (open !== undefined && onOpenChange !== undefined) {
    const handleClick = (event: MouseEvent) => {
      onClick?.(event as MouseEvent<HTMLButtonElement>);
      if (!event.defaultPrevented && !disabled) {
        onOpenChange(true);
      }
    };
    const shared = {
      "aria-haspopup": "dialog" as const,
      "aria-expanded": open,
      disabled,
      onClick: handleClick,
    };
    if (isValidElement(render)) {
      const element = render as ReactElement<Record<string, unknown>>;
      return cloneElement(element, {
        ...shared,
        className: cx(element.props.className as string | undefined, className),
      });
    }
    return (
      <Button {...rest} {...shared} variant={variant} size={size} className={className} style={style as CSSProperties | undefined}>
        {children as ReactNode}
      </Button>
    );
  }
  const triggerProps = {
    variant,
    size,
    className,
    render,
    disabled,
    onClick,
    style,
    ...rest,
    children,
  };
  return narrow ? <DrawerTrigger {...triggerProps} /> : <DialogTrigger {...triggerProps} />;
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
          {/* Fixed handle row (audit G3): full-height sheets keep a
              visible drag pill instead of collapsing it to nothing. */}
          <div className="flex h-6 items-start justify-center">
            <DrawerHandle tabIndex={-1} aria-label="resize sheet" />
          </div>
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
