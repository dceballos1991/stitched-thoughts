"use client";

import type { ComponentProps } from "react";
import {
  Menu as SdkMenu,
  MenuArrow as SdkMenuArrow,
  MenuCheckboxItem as SdkMenuCheckboxItem,
  MenuContent as SdkMenuContent,
  MenuContextTrigger as SdkMenuContextTrigger,
  MenuGroup as SdkMenuGroup,
  MenuGroupLabel as SdkMenuGroupLabel,
  MenuItem as SdkMenuItem,
  MenuItemIcon as SdkMenuItemIcon,
  MenuItemIndicator as SdkMenuItemIndicator,
  MenuRadioGroup as SdkMenuRadioGroup,
  MenuRadioItem as SdkMenuRadioItem,
  MenuSeparator as SdkMenuSeparator,
  MenuShortcut as SdkMenuShortcut,
  MenuSub as SdkMenuSub,
  MenuSubContent as SdkMenuSubContent,
  MenuSubTrigger as SdkMenuSubTrigger,
  MenuTrigger as SdkMenuTrigger,
} from "@ui-sdk/react/menu";
import type { ButtonSize, ButtonVariant } from "./button";
import { buttonClassName } from "./button";
import { cx } from "./cx";
import { useOpenSound } from "./sound/use-open-sound";

export type MenuProps = ComponentProps<typeof SdkMenu>;
export type MenuContentProps = Omit<ComponentProps<typeof SdkMenuContent>, "className"> & { className?: string };
export type MenuItemProps = Omit<ComponentProps<typeof SdkMenuItem>, "className"> & { className?: string };
export type MenuCheckboxItemProps = Omit<ComponentProps<typeof SdkMenuCheckboxItem>, "className"> & { className?: string };
export type MenuRadioItemProps = Omit<ComponentProps<typeof SdkMenuRadioItem>, "className"> & { className?: string };
export type MenuRadioGroupProps = Omit<ComponentProps<typeof SdkMenuRadioGroup>, "className"> & { className?: string };
export type MenuSubTriggerProps = Omit<ComponentProps<typeof SdkMenuSubTrigger>, "className"> & { className?: string };
export type MenuSeparatorProps = Omit<ComponentProps<typeof SdkMenuSeparator>, "className"> & { className?: string };
export type MenuGroupProps = Omit<ComponentProps<typeof SdkMenuGroup>, "className"> & { className?: string };
export type MenuGroupLabelProps = Omit<ComponentProps<typeof SdkMenuGroupLabel>, "className"> & { className?: string };
export type MenuItemIconProps = Omit<ComponentProps<typeof SdkMenuItemIcon>, "className"> & { className?: string };
export type MenuItemIndicatorProps = Omit<ComponentProps<typeof SdkMenuItemIndicator>, "className"> & { className?: string };
export type MenuShortcutProps = Omit<ComponentProps<typeof SdkMenuShortcut>, "className"> & { className?: string };
export type MenuArrowProps = Omit<ComponentProps<typeof SdkMenuArrow>, "className"> & { className?: string };
export type MenuTriggerProps = Omit<ComponentProps<typeof SdkMenuTrigger>, "className"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
};
export type MenuContextTriggerProps = Omit<ComponentProps<typeof SdkMenuContextTrigger>, "className"> & {
  className?: string;
};
export type MenuSubProps = ComponentProps<typeof SdkMenuSub>;

const itemClasses =
  "flex min-h-9 cursor-pointer items-center gap-2 rounded-xs px-2 py-1.5 font-mono text-ui text-ink outline-none transition-colors duration-quick ease-ink pointer-coarse:min-h-11 active:bg-ink-wash data-highlighted:bg-ink-wash data-disabled:text-ink-faint data-disabled:opacity-60 data-destructive:text-danger";

/*
 * The menu sounds its own opening and closing (W2): a trigger press
 * flicks it open, a deliberate dismissal settles it shut. Hover
 * submenus, background dismissals and imperative opens stay silent.
 */
export function Menu(props: MenuProps) {
  const onOpenChange = useOpenSound({
    open: props.open,
    defaultOpen: props.defaultOpen,
    onOpenChange: props.onOpenChange as
      | ((open: boolean, details?: { reason?: string; canceled?: boolean }) => void)
      | undefined,
    openName: "menu.open",
    closeName: "menu.close",
  });
  return <SdkMenu {...props} onOpenChange={onOpenChange as MenuProps["onOpenChange"]} />;
}

export function MenuTrigger({ variant = "secondary", size = "md", className, render, ...props }: MenuTriggerProps) {
  /* A render element owns its styling; never stack button classes on it (code#4). */
  return (
    <SdkMenuTrigger
      {...props}
      render={render}
      className={render ? className : buttonClassName(variant, size, className)}
    />
  );
}

export function MenuContextTrigger({ className, ...props }: MenuContextTriggerProps) {
  return <SdkMenuContextTrigger {...props} className={cx("inline-flex", className)} />;
}

const contentClasses =
  "z-50 max-h-(--available-height) min-w-48 max-w-(--available-width) overflow-y-auto rounded-xs border border-rule bg-paper-raised p-1 text-ink shadow-float outline-none transition-all duration-overlay ease-ink origin-(--transform-origin) data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none";

export function MenuContent({ className, ...props }: MenuContentProps) {
  return <SdkMenuContent {...props} className={cx(contentClasses, className)} />;
}

export function MenuItem({ className, ...props }: MenuItemProps) {
  return <SdkMenuItem {...props} className={cx(itemClasses, className)} />;
}

export function MenuCheckboxItem({ className, ...props }: MenuCheckboxItemProps) {
  return <SdkMenuCheckboxItem {...props} className={cx(itemClasses, className)} />;
}

export function MenuRadioItem({ className, ...props }: MenuRadioItemProps) {
  return <SdkMenuRadioItem {...props} className={cx(itemClasses, className)} />;
}

export function MenuRadioGroup({ className, ...props }: MenuRadioGroupProps) {
  return <SdkMenuRadioGroup {...props} className={cx("flex flex-col", className)} />;
}

export function MenuSub(props: MenuSubProps) {
  return <SdkMenuSub {...props} />;
}

export function MenuSubTrigger({ className, ...props }: MenuSubTriggerProps) {
  return <SdkMenuSubTrigger {...props} className={cx(itemClasses, className)} />;
}

export type MenuSubContentProps = Omit<ComponentProps<typeof SdkMenuSubContent>, "className"> & {
  className?: string;
};

export function MenuSubContent({ className, ...props }: MenuSubContentProps) {
  return <SdkMenuSubContent {...props} className={cx(contentClasses, className)} />;
}

export function MenuSeparator({ className, ...props }: MenuSeparatorProps) {
  return <SdkMenuSeparator {...props} className={cx("mx-2 my-1 h-px bg-rule", className)} />;
}

export function MenuGroup({ className, ...props }: MenuGroupProps) {
  return <SdkMenuGroup {...props} className={cx("flex flex-col py-1", className)} />;
}

export function MenuGroupLabel({ className, ...props }: MenuGroupLabelProps) {
  return (
    <SdkMenuGroupLabel
      {...props}
      className={cx("px-2 pt-2 pb-1 font-mono text-micro tracking-wider text-ink-faint uppercase", className)}
    />
  );
}

export function MenuItemIcon({ className, ...props }: MenuItemIconProps) {
  return (
    <SdkMenuItemIcon
      {...props}
      className={cx("inline-flex size-4 shrink-0 items-center justify-center text-ink-soft", className)}
    />
  );
}

export function MenuItemIndicator({ className, ...props }: MenuItemIndicatorProps) {
  return (
    <SdkMenuItemIndicator
      {...props}
      className={cx("inline-flex size-4 shrink-0 items-center justify-center text-ink", className)}
    />
  );
}

export function MenuShortcut({ className, ...props }: MenuShortcutProps) {
  return (
    <SdkMenuShortcut {...props} className={cx("ml-auto pl-4 font-mono text-meta text-ink-faint", className)} />
  );
}

export function MenuArrow({ className, ...props }: MenuArrowProps) {
  return <SdkMenuArrow {...props} className={cx("size-2 rotate-45 bg-paper-raised", className)} />;
}
