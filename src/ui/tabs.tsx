"use client";

import { useRef, type ComponentProps } from "react";
import {
  Tabs as SdkTabs,
  TabsIndicator as SdkTabsIndicator,
  TabsList as SdkTabsList,
  TabsPanel as SdkTabsPanel,
  TabsTab as SdkTabsTab,
  TabsTabIcon as SdkTabsTabIcon,
} from "@ui-sdk/react/tabs";
import { cx } from "./cx";
import { useSoundOptional } from "./sound/provider";

export type TabsProps = Omit<ComponentProps<typeof SdkTabs>, "className"> & { className?: string };
export type TabsListProps = Omit<ComponentProps<typeof SdkTabsList>, "className"> & { className?: string };
export type TabsTabProps = Omit<ComponentProps<typeof SdkTabsTab>, "className"> & { className?: string };
export type TabsTabIconProps = Omit<ComponentProps<typeof SdkTabsTabIcon>, "className"> & { className?: string };
export type TabsIndicatorProps = Omit<ComponentProps<typeof SdkTabsIndicator>, "className"> & { className?: string };
export type TabsPanelProps = Omit<ComponentProps<typeof SdkTabsPanel>, "className"> & { className?: string };

/* User-caused selection changes only: a press or list navigation. The SDK
   also reports find-in-page, item-removed and imperative (controller)
   changes, which are not a tab switch by the user (docs/SOUND.md). */
const USER_TAB_REASONS = new Set(["item-press", "list-navigation"]);

export function Tabs({ className, value, defaultValue, onValueChange, ...props }: TabsProps) {
  const sound = useSoundOptional();
  const previousRef = useRef<string | null>(value ?? defaultValue ?? null);

  const handleValueChange: TabsProps["onValueChange"] = (next, details) => {
    const changed = next !== null && next !== previousRef.current;
    onValueChange?.(next, details);
    const userCaused =
      details === undefined ||
      (USER_TAB_REASONS.has(details.reason) && details.canceled !== true);
    if (next !== previousRef.current) {
      previousRef.current = next;
    }
    if (changed && userCaused) {
      sound?.play("nav.tab");
    }
  };

  return (
    <SdkTabs
      {...props}
      value={value}
      defaultValue={defaultValue}
      onValueChange={handleValueChange}
      className={cx("flex flex-col", className)}
    />
  );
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
        "inline-flex cursor-pointer items-center gap-2 px-3 py-2 font-mono text-meta tracking-wider whitespace-nowrap text-ink-faint transition-colors duration-quick ease-ink pointer-coarse:min-h-11 hover:text-ink-soft active:text-ink focus-visible:-outline-offset-2 data-disabled:text-ink-faint data-disabled:opacity-60 data-selected:text-ink",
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
