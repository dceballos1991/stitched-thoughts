"use client";

import type { ComponentProps } from "react";
import {
  Tabs as SdkTabs,
  TabsIndicator as SdkTabsIndicator,
  TabsList as SdkTabsList,
  TabsPanel as SdkTabsPanel,
  TabsTab as SdkTabsTab,
  TabsTabIcon as SdkTabsTabIcon,
} from "@ui-sdk/react/tabs";
import { cx } from "./cx";

export type TabsProps = Omit<ComponentProps<typeof SdkTabs>, "className"> & { className?: string };
export type TabsListProps = Omit<ComponentProps<typeof SdkTabsList>, "className"> & { className?: string };
export type TabsTabProps = Omit<ComponentProps<typeof SdkTabsTab>, "className"> & { className?: string };
export type TabsTabIconProps = Omit<ComponentProps<typeof SdkTabsTabIcon>, "className"> & { className?: string };
export type TabsIndicatorProps = Omit<ComponentProps<typeof SdkTabsIndicator>, "className"> & { className?: string };
export type TabsPanelProps = Omit<ComponentProps<typeof SdkTabsPanel>, "className"> & { className?: string };

export function Tabs({ className, ...props }: TabsProps) {
  return <SdkTabs {...props} className={cx("flex flex-col", className)} />;
}

export function TabsList({ className, ...props }: TabsListProps) {
  return (
    <SdkTabsList
      {...props}
      className={cx("relative flex items-center gap-1 overflow-x-auto border-b border-rule", className)}
    />
  );
}

export function TabsTab({ className, ...props }: TabsTabProps) {
  return (
    <SdkTabsTab
      {...props}
      className={cx(
        "inline-flex cursor-pointer items-center gap-2 px-3 py-2 font-mono text-meta tracking-wider whitespace-nowrap text-ink-faint uppercase transition-colors duration-calm ease-ink pointer-coarse:min-h-11 hover:text-ink-soft data-disabled:text-ink-faint data-disabled:opacity-60 data-selected:text-ink",
        className,
      )}
    />
  );
}

export function TabsTabIcon({ className, ...props }: TabsTabIconProps) {
  return (
    <SdkTabsTabIcon {...props} className={cx("inline-flex size-4 items-center justify-center", className)} />
  );
}

export function TabsIndicator({ className, ...props }: TabsIndicatorProps) {
  return (
    <SdkTabsIndicator
      {...props}
      className={cx(
        "pointer-events-none invisible absolute bottom-0 left-(--active-tab-left) h-px w-(--active-tab-width) bg-ink transition-all duration-calm ease-ink data-visible:visible",
        className,
      )}
    />
  );
}

export function TabsPanel({ className, ...props }: TabsPanelProps) {
  return (
    <SdkTabsPanel
      {...props}
      className={cx(
        "pt-4 transition-opacity duration-calm ease-ink data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
        className,
      )}
    />
  );
}
