"use client";

import type { ComponentProps, KeyboardEvent } from "react";
import {
  Input as SdkInput,
  InputClear as SdkInputClear,
  InputGroup as SdkInputGroup,
} from "@ui-sdk/react/input";
import { cx } from "./cx";
import { useSoundOptional } from "./sound/provider";
import type { SoundName } from "@/styles/sound-tokens";

/** The nib sound for a keydown, or null when the key makes none (sound#17). */
function typingSoundForKey(key: string): SoundName | null {
  if (key === "Backspace" || key === "Delete") return "type.erase";
  if (key === "Enter") return "type.newline";
  if (key === " ") return "type.space";
  if (key.length !== 1) return null;
  return /[\p{L}\p{N}]/u.test(key) ? "type.letter" : "type.punct";
}

export type InputProps = Omit<ComponentProps<typeof SdkInput>, "className"> & { className?: string };
export type InputGroupProps = Omit<ComponentProps<typeof SdkInputGroup>, "className"> & { className?: string };
export type InputClearProps = Omit<ComponentProps<typeof SdkInputClear>, "className"> & { className?: string };

/*
 * Focus shows as the ink border alone — no offset outline ring around a
 * bordered field (design#15). Buttons keep the global :focus-visible ring.
 * Text selection is a neutral ink wash, never the seal (flows#5), so a
 * read-only link copied from a field reads as ink, not as an error.
 */
export function Input({ className, onKeyDown, readOnly, ...props }: InputProps) {
  const sound = useSoundOptional();
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (sound !== null && !readOnly && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const name = typingSoundForKey(event.key);
      if (name !== null) {
        sound.play(name);
      }
    }
    onKeyDown?.(event);
  };
  return (
    <SdkInput
      {...props}
      readOnly={readOnly}
      onKeyDown={handleKeyDown}
      className={cx(
        "h-11 w-full rounded-xs border border-rule bg-paper-sunken px-3 font-mono text-ui text-ink transition-colors duration-calm ease-ink selection:bg-ink-wash selection:text-ink placeholder:text-ink-faint hover:border-rule-strong focus:border-ink focus:outline-none aria-invalid:border-danger aria-invalid:focus:border-danger data-disabled:bg-transparent data-disabled:text-ink-faint",
        className,
      )}
    />
  );
}

export function InputGroup({ className, ...props }: InputGroupProps) {
  return (
    <SdkInputGroup
      {...props}
      className={cx(
        "flex h-11 w-full items-center gap-2 rounded-xs border border-rule bg-paper-sunken px-3 transition-colors duration-calm ease-ink focus-within:border-ink focus-within:outline-none hover:border-rule-strong data-disabled:opacity-60",
        className,
      )}
    />
  );
}

export function InputClear({ className, ...props }: InputClearProps) {
  return (
    <SdkInputClear
      {...props}
      className={cx(
        "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-xs text-ink-faint transition-colors duration-quick ease-ink pointer-coarse:size-11 hover:bg-ink-wash hover:text-ink active:bg-ink-wash active:text-ink",
        className,
      )}
    />
  );
}
