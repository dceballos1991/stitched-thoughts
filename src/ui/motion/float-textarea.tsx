"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CompositionEvent,
  type Ref,
} from "react";
import { Textarea, type TextareaProps } from "../textarea";
import { useMediaQuery } from "../media-query";
import { cx } from "../cx";
import { FloatGlyphs, useFloatMarks } from "./float-in-text";

export type FloatTextareaProps = TextareaProps & {
  /**
   * Float each newly typed grapheme into place. Default true; the plain
   * Textarea renders instead when false, when disabled/read-only, or
   * under reduced motion. Typing, caret, selection, IME, paste and
   * mobile keyboards all stay native — only the ink is mirrored.
   */
  float?: boolean;
  /**
   * Classes for the mirror's ink (font size, style). Defaults to the
   * composer's serif piece size; a caller sizing its textarea larger
   * (the home hero's title line) passes the matching size so the
   * mirror wraps exactly where the native element wraps.
   */
  mirrorClassName?: string;
};

function toText(value: TextareaProps["value"] | TextareaProps["defaultValue"]): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

function setRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref !== null && typeof ref === "object") {
    (ref as { current: T | null }).current = value;
  }
}

/**
 * A real textarea whose freshly typed characters rise from just below
 * the line and settle, like a typewriter carriage bringing each glyph
 * to the paper. The native element keeps every behaviour — caret
 * (caret-coloured over transparent ink), selection, IME composition
 * (underlined natively while composing, floating only on commit),
 * paste, deletion and scrolling — while a pointer-transparent mirror
 * underneath paints the same text, font-matched and scroll-synced,
 * with only the newest graphemes wrapping in float spans. Settled
 * text stays plain text nodes, so long writing stays cheap.
 */
export const FloatTextarea = forwardRef<HTMLTextAreaElement, FloatTextareaProps>(
  function FloatTextarea(props, forwardedRef) {
    const {
      float = true,
      mirrorClassName,
      className,
      value,
      defaultValue,
      disabled,
      readOnly,
      onValueChange,
      onInput,
      onScroll,
      onCompositionStart,
      onCompositionEnd,
      ...rest
    } = props;

    const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
    const useFloat = float && !reduced && !disabled && !readOnly;

    const [internal, setInternal] = useState(() => toText(defaultValue));
    const [composing, setComposing] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const backdropRef = useRef<HTMLDivElement | null>(null);
    const current = value !== undefined ? toText(value) : internal;
    const marks = useFloatMarks(current, composing || !useFloat);

    const syncBackdrop = useCallback(() => {
      const area = textareaRef.current;
      const inner = backdropRef.current;
      if (area === null || inner === null) return;
      inner.style.transform = `translate3d(${-area.scrollLeft}px, ${-area.scrollTop}px, 0)`;
      /* clientWidth excludes the scrollbar, so wrapped lines break
         exactly where the textarea breaks them. */
      inner.style.width = `${area.clientWidth}px`;
    }, []);

    const handleRef = useCallback(
      (node: HTMLTextAreaElement | null) => {
        textareaRef.current = node;
        setRef(forwardedRef, node);
      },
      [forwardedRef],
    );

    /* Keep the mirror aligned as the area resizes or its text rewraps. */
    useEffect(() => {
      if (!useFloat) return;
      syncBackdrop();
      const area = textareaRef.current;
      if (area === null || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(syncBackdrop);
      observer.observe(area);
      return () => observer.disconnect();
    }, [useFloat, syncBackdrop, current]);

    if (!useFloat) {
      return (
        <Textarea
          {...rest}
          ref={forwardedRef}
          className={className}
          value={value}
          defaultValue={defaultValue}
          disabled={disabled}
          readOnly={readOnly}
          onValueChange={onValueChange}
          onInput={onInput}
          onScroll={onScroll}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
        />
      );
    }

    const handleCompositionStart = (event: CompositionEvent<HTMLTextAreaElement>) => {
      setComposing(true);
      onCompositionStart?.(event);
    };
    const handleCompositionEnd = (event: CompositionEvent<HTMLTextAreaElement>) => {
      setComposing(false);
      onCompositionEnd?.(event);
    };

    return (
      <div className="relative">
        <div
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-quick ease-ink",
            composing ? "opacity-0" : "opacity-100",
          )}
        >
          <div
            ref={backdropRef}
            className={cx("font-serif text-piece whitespace-pre-line text-ink", mirrorClassName)}
          >
            <FloatGlyphs text={current} marks={marks} />
          </div>
        </div>
        <Textarea
          {...rest}
          ref={handleRef}
          /* Caller classes first: the float ink state wins the merge, so
             the mirror below stays the only painted text. */
          className={cx(className, "relative", composing ? "text-ink" : "text-transparent", "caret-ink")}
          value={value}
          defaultValue={defaultValue}
          disabled={disabled}
          readOnly={readOnly}
          onValueChange={(next, details) => {
            setInternal(next);
            onValueChange?.(next, details);
          }}
          onInput={onInput}
          onScroll={(event) => {
            syncBackdrop();
            onScroll?.(event);
          }}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
        />
      </div>
    );
  },
);
