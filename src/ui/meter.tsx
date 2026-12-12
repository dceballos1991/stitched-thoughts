"use client";

import type { ComponentProps } from "react";
import {
  Meter as SdkMeter,
  MeterIndicator as SdkMeterIndicator,
  MeterLabel as SdkMeterLabel,
  MeterTrack as SdkMeterTrack,
  MeterValue as SdkMeterValue,
} from "@ui-sdk/react/meter";
import { cx } from "./cx";

export type MeterProps = Omit<ComponentProps<typeof SdkMeter>, "className"> & { className?: string };
export type MeterTrackProps = Omit<ComponentProps<typeof SdkMeterTrack>, "className"> & { className?: string };
export type MeterIndicatorProps = Omit<ComponentProps<typeof SdkMeterIndicator>, "className"> & {
  className?: string;
};
export type MeterLabelProps = Omit<ComponentProps<typeof SdkMeterLabel>, "className"> & { className?: string };
export type MeterValueProps = Omit<ComponentProps<typeof SdkMeterValue>, "className"> & { className?: string };

export function Meter({ className, ...props }: MeterProps) {
  return <SdkMeter {...props} className={cx("flex items-center gap-2 font-mono text-meta text-ink", className)} />;
}

export function MeterTrack({ className, ...props }: MeterTrackProps) {
  return <SdkMeterTrack {...props} className={cx("h-0.5 w-10 shrink-0 bg-rule", className)} />;
}

export function MeterIndicator({ className, ...props }: MeterIndicatorProps) {
  return (
    <SdkMeterIndicator
      {...props}
      className={cx("h-full bg-ink transition-all duration-calm ease-ink motion-reduce:transition-none", className)}
    />
  );
}

export function MeterLabel({ className, ...props }: MeterLabelProps) {
  return <SdkMeterLabel {...props} className={cx("font-mono text-meta text-ink-soft", className)} />;
}

export function MeterValue({ className, ...props }: MeterValueProps) {
  return <SdkMeterValue {...props} className={cx("font-mono text-meta", className)} />;
}
