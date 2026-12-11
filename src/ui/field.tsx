"use client";

import type { ComponentProps, ReactNode } from "react";
import {
  Field as SdkField,
  FieldDescription as SdkFieldDescription,
  FieldError as SdkFieldError,
  FieldGroup as SdkFieldGroup,
  FieldLabel as SdkFieldLabel,
  FieldLegend as SdkFieldLegend,
  FieldSet as SdkFieldSet,
} from "@ui-sdk/react/field";
import { cx } from "./cx";

/*
 * `count` renders right-aligned in the footer row; `error` renders in the
 * same row on the left (design#13). Either may also be composed by hand with
 * FieldError / FieldCount as children.
 */
export type FieldProps = Omit<ComponentProps<typeof SdkField>, "className" | "children"> & {
  count?: ReactNode;
  error?: ReactNode;
  children?: ReactNode;
  className?: string;
};
export type FieldLabelProps = Omit<ComponentProps<typeof SdkFieldLabel>, "className"> & { className?: string };
export type FieldDescriptionProps = Omit<ComponentProps<typeof SdkFieldDescription>, "className"> & { className?: string };
export type FieldErrorProps = Omit<ComponentProps<typeof SdkFieldError>, "className"> & { className?: string };
export type FieldCountProps = Omit<ComponentProps<"span">, "className"> & { className?: string };
export type FieldSetProps = Omit<ComponentProps<typeof SdkFieldSet>, "className"> & { className?: string };
export type FieldLegendProps = Omit<ComponentProps<typeof SdkFieldLegend>, "className"> & { className?: string };
export type FieldGroupProps = Omit<ComponentProps<typeof SdkFieldGroup>, "className"> & { className?: string };

export function Field({ count, error, invalid, className, children, ...props }: FieldProps) {
  const showFooter = count !== undefined || error !== undefined;
  return (
    <SdkField {...props} invalid={invalid || error !== undefined} className={cx("flex flex-col gap-1.5", className)}>
      {children}
      {showFooter ? (
        <div className="flex items-baseline justify-between gap-4">
          {error !== undefined ? <FieldError>{error}</FieldError> : <span />}
          {count !== undefined ? <FieldCount>{count}</FieldCount> : null}
        </div>
      ) : null}
    </SdkField>
  );
}

export function FieldLabel({ className, ...props }: FieldLabelProps) {
  return (
    <SdkFieldLabel
      {...props}
      className={cx("font-mono text-meta text-ink-soft data-disabled:text-ink-faint data-invalid:text-danger", className)}
    />
  );
}

export function FieldDescription({ className, ...props }: FieldDescriptionProps) {
  return (
    <SdkFieldDescription
      {...props}
      className={cx("font-mono text-meta text-ink-faint data-disabled:text-ink-faint", className)}
    />
  );
}

export function FieldError({ className, ...props }: FieldErrorProps) {
  return (
    <SdkFieldError
      {...props}
      className={cx("font-mono text-meta text-danger data-disabled:text-ink-faint", className)}
    />
  );
}

/** Right-aligned meta count, e.g. "3 / 6 words". Turn it danger from the caller when over. */
export function FieldCount({ className, ...props }: FieldCountProps) {
  return <span {...props} className={cx("ml-auto shrink-0 font-mono text-meta text-ink-faint", className)} />;
}

export function FieldSet({ className, ...props }: FieldSetProps) {
  return <SdkFieldSet {...props} className={cx("flex flex-col gap-3", className)} />;
}

export function FieldLegend({ className, ...props }: FieldLegendProps) {
  return (
    <SdkFieldLegend
      {...props}
      className={cx("font-mono text-micro tracking-wider text-ink-soft uppercase data-disabled:text-ink-faint", className)}
    />
  );
}

export function FieldGroup({ className, ...props }: FieldGroupProps) {
  return <SdkFieldGroup {...props} className={cx("flex flex-col gap-4", className)} />;
}
