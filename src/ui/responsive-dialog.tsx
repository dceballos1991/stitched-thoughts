"use client";

import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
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
  onOpenChangeComplete?: (open: boolean) => void;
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
  /* The narrow sheet element and its caller's initialFocus setting,
     kept for the delayed field focus in ResponsiveDialog (below). */
  sheetRef: RefObject<HTMLElement | null>;
  initialFocusRef: RefObject<unknown>;
}>({ narrow: false, sheetRef: { current: null }, initialFocusRef: { current: null } });

function useNarrow(): boolean {
  return useContext(ResponsiveContext).narrow;
}

/* The first field or control inside the sheet, never the resize
   handle (a11y#12): the handle is out of the tab order (pointer and
   programmatic focus still work). Used by the delayed narrow focus. */
const FIRST_CONTROL_SELECTOR =
  'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]):not([data-slot="drawer-handle"]), [tabindex="0"]:not([data-slot="drawer-handle"])';

/*
 * On narrow screens the sheet opens with focus on the sheet itself,
 * and the field takes focus only once the open animation has settled
 * (onOpenChangeComplete, with a timed fallback for sheets the SDK
 * mounts already open and does not animate). Focusing a field at
 * mount raised the phone keyboard during the sheet's own spring, so
 * the keyboard's viewport settle stacked on the enter animation and
 * the sheet flew. Delayed, the keyboard arrives after the sheet is
 * at rest and the sheet simply settles above it. An explicit
 * initialFocus from the caller still names the field; "content"
 * keeps focus on the sheet, as the SDK would.
 */
export function ResponsiveDialog({ children, onOpenChangeComplete, ...props }: ResponsiveDialogProps) {
  const narrow = useIsNarrow();
  const sheetRef = useRef<HTMLElement | null>(null);
  const initialFocusRef = useRef<unknown>(null);

  const focusSheetField = useCallback(() => {
    const root = sheetRef.current ?? document.querySelector<HTMLElement>('[data-slot="drawer-content"]');
    if (root === null) {
      return;
    }
    const active = document.activeElement;
    /* Focus already resting on a control inside the sheet (the
       caller focused it, or the reader tabbed in during the open):
       never pull it away. Focus on the sheet itself is the resting
       state the delayed focus replaces. */
    if (active !== null && active !== root && root.contains(active)) {
      return;
    }
    const setting = initialFocusRef.current;
    if (setting === "content" || setting === "none") {
      return;
    }
    let target: HTMLElement | null = null;
    if (typeof setting === "string") {
      target = root.querySelector<HTMLElement>(setting);
    } else if (typeof setting === "function") {
      const resolved = (setting as () => unknown)();
      target =
        resolved instanceof HTMLElement
          ? resolved
          : typeof resolved === "string"
            ? root.querySelector<HTMLElement>(resolved)
            : null;
    } else if (setting instanceof HTMLElement) {
      target = setting;
    }
    target ??= root.querySelector<HTMLElement>(FIRST_CONTROL_SELECTOR);
    target?.focus({ preventScroll: true });
  }, []);

  const handleOpenChangeComplete = (open: boolean) => {
    onOpenChangeComplete?.(open);
    if (open && narrow) {
      /* The complete callback tracks the presence transition (the
         sheet's 120ms fade), not the sheet's travel, so a short
         grace lets the rise itself finish first. The fallback timer
         below lands in the same window; whichever runs first wins
         and the other no-ops on the focus guard. */
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.setTimeout(focusSheetField, reduced ? 0 : 250);
    }
  };

  /* Sheets mounted open skip the enter animation (and its complete
     callback) in the SDK; refocus from a timer so the field still
     lands after mount. Cleared on close and unmount. The delay sits
     past the sheet's own settle (~400ms spring); with reduced motion
     there is no enter to wait out. */
  useEffect(() => {
    if (!props.open || !narrow) {
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(focusSheetField, reduced ? 0 : 450);
    return () => window.clearTimeout(timer);
  }, [props.open, narrow, focusSheetField]);

  return (
    <ResponsiveContext.Provider
      value={{ narrow, open: props.open, onOpenChange: props.onOpenChange, sheetRef, initialFocusRef }}
    >
      {narrow ? (
        <Drawer {...props} onOpenChangeComplete={handleOpenChangeComplete}>
          {children}
        </Drawer>
      ) : (
        <Dialog {...props} onOpenChangeComplete={handleOpenChangeComplete}>
          {children}
        </Dialog>
      )}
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

export function ResponsiveDialogContent({ children, ...props }: ResponsiveDialogContentProps) {
  const narrow = useNarrow();
  const { sheetRef, initialFocusRef } = useContext(ResponsiveContext);
  /* Hand the caller's focus setting to the root's delayed focus (see
     ResponsiveDialog): the narrow sheet itself takes focus at open
     ("content", never the resize handle, a11y#12), and the named
     field — or the first control when the caller named none — takes
     it once the open animation settles. */
  useEffect(() => {
    initialFocusRef.current = props.initialFocus ?? null;
  }, [props.initialFocus, initialFocusRef]);
  if (narrow) {
    return (
      <>
        <DrawerBackdrop />
        <DrawerContent
          {...props}
          initialFocus="content"
          ref={(el) => {
            sheetRef.current = el;
          }}
        >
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
