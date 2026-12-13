"use client";

import { createContext, useContext, useRef, type ComponentProps, type ReactNode } from "react";
import {
  Toggle as SdkToggle,
  ToggleGroup as SdkToggleGroup,
  ToggleIcon as SdkToggleIcon,
} from "@ui-sdk/react/toggle";
import { cx } from "./cx";
import { useSoundOptional } from "./sound/provider";

export type ToggleVariant = "default" | "icon";

export type ToggleProps = Omit<ComponentProps<typeof SdkToggle>, "className"> & {
  variant?: ToggleVariant;
  /*
   * The press sound (W2): a user press clicks toggle.on/off from the
   * wrapper. Pass sound={false} only when the toggle already carries
   * its own semantic sound (keep, follow), so the press sounds once.
   */
  sound?: boolean;
  className?: string;
};
export type ToggleGroupProps = Omit<ComponentProps<typeof SdkToggleGroup>, "className"> & {
  sound?: boolean;
  className?: string;
};
export type ToggleIconProps = Omit<ComponentProps<typeof SdkToggleIcon>, "className"> & { className?: string };

/*
 * "default" presses ink-filled (bg-ink, paper label). "icon" leaves the
 * button's background and border unchanged when pressed, so only the glyph
 * inside it can fill (e.g. a kept bookmark) — the press never floods.
 */
const variantClasses: Record<ToggleVariant, string> = {
  default:
    "data-pressed:border-ink data-pressed:bg-ink data-pressed:text-paper data-pressed:hover:text-paper",
  icon: "",
};

/*
 * Inside a ToggleGroup the group owns the press sound: the SDK fires
 * both the item's onPressedChange and the group's onValueChange for
 * one press, so items in a group stay silent here.
 */
const ToggleGroupContext = createContext(false);

/* User presses only: an imperative controller write is not a press
   (the Tabs rule, docs/SOUND.md). */
export function Toggle({ variant = "default", sound = true, className, pressed, defaultPressed, onPressedChange, ...props }: ToggleProps) {
  const soundApi = useSoundOptional();
  const inGroup = useContext(ToggleGroupContext);
  const previousRef = useRef<boolean | "mixed">(pressed ?? defaultPressed ?? false);

  const handlePressedChange: ToggleProps["onPressedChange"] = (next, details) => {
    const changed = next !== previousRef.current;
    onPressedChange?.(next, details);
    if (next !== previousRef.current) {
      previousRef.current = next;
    }
    const userCaused =
      details === undefined ||
      (details.reason === "press" && details.canceled !== true);
    if (changed && userCaused && sound && !inGroup) {
      soundApi?.play(next ? "toggle.on" : "toggle.off");
    }
  };

  return (
    <SdkToggle
      {...props}
      pressed={pressed}
      defaultPressed={defaultPressed}
      onPressedChange={handlePressedChange}
      className={cx(
        "inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-xs border border-transparent px-3 font-mono text-ui text-ink-soft transition-colors duration-quick ease-ink select-none pointer-coarse:h-11 hover:bg-ink-wash hover:text-ink active:bg-ink-wash focus-visible:-outline-offset-2 data-disabled:text-ink-faint",
        variantClasses[variant],
        className,
      )}
    />
  );
}

export function ToggleGroup({ sound = true, className, value, defaultValue, onValueChange, children, ...props }: ToggleGroupProps) {
  const soundApi = useSoundOptional();
  const previousRef = useRef<readonly unknown[]>(value ?? defaultValue ?? []);

  const handleValueChange: ToggleGroupProps["onValueChange"] = (next, details) => {
    const prev = previousRef.current as readonly unknown[];
    const changed =
      next.length !== prev.length || next.some((item, i) => item !== prev[i]);
    onValueChange?.(next, details);
    previousRef.current = next as readonly unknown[];
    const userCaused =
      details === undefined ||
      (details.reason === "item-press" && details.canceled !== true);
    if (changed && userCaused && sound) {
      soundApi?.play(next.length < prev.length ? "toggle.off" : "toggle.on");
    }
  };

  return (
    <ToggleGroupContext.Provider value={true}>
      <SdkToggleGroup
        {...props}
        value={value}
        defaultValue={defaultValue}
        onValueChange={handleValueChange}
        className={cx("inline-flex items-center gap-0.5 rounded-xs border border-rule p-0.5 pointer-coarse:p-0", className)}
      >
        {children as ReactNode}
      </SdkToggleGroup>
    </ToggleGroupContext.Provider>
  );
}

export function ToggleIcon({ className, ...props }: ToggleIconProps) {
  return (
    <SdkToggleIcon {...props} className={cx("inline-flex size-4 items-center justify-center", className)} />
  );
}
