"use client";

import { useId, useRef } from "react";
import { TITLE_MAX_WORDS } from "@/domain/rules";
import type { Form, Signature } from "@/domain/types";
import {
  Button,
  cx,
  Field,
  FieldLabel,
  Input,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Textarea,
} from "@/ui";
import { insertSeedAt, SignatureControl, ThresholdAnnouncer, WordCounts, ZeroWordsHint } from "./controls";
import { useTypingSound, useWordLimitSound } from "./sound-hooks";

/** The fields of the new-thread sheet. All values are controlled by the caller, so a draft survives closing the sheet. */
export function NewThreadForm({
  form,
  onFormChange,
  title,
  onTitleChange,
  titleCount,
  text,
  onTextChange,
  seed,
  count,
  limit,
  limitReason,
  wordsLeft,
  signature,
  onSignatureChange,
  penName,
  titleInputId,
}: {
  form: Form;
  onFormChange: (form: Form) => void;
  title: string;
  onTitleChange: (title: string) => void;
  titleCount: number;
  text: string;
  onTextChange: (text: string) => void;
  seed: string;
  count: number;
  limit: number;
  limitReason: string | null;
  wordsLeft: number;
  signature: Signature;
  onSignatureChange: (signature: Signature) => void;
  penName: string;
  /** Lets the sheet put initial focus on the title field. */
  titleInputId?: string;
}) {
  const typing = useTypingSound();
  useWordLimitSound(count, limit);
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const countsId = `${baseId}-counts`;
  const zeroHintId = `${baseId}-zero-hint`;
  const reasonId = `${baseId}-reason`;
  const titleOver = titleCount > TITLE_MAX_WORDS;
  const titlePunctuationOnly = title.trim() !== "" && titleCount === 0;
  const titleError = titleOver
    ? "titles are up to 6 words."
    : titlePunctuationOnly
      ? "words need a letter or a number."
      : undefined;
  const punctuationOnly = text.trim() !== "" && count === 0;
  const describedBy = [countsId, punctuationOnly ? zeroHintId : null, limitReason !== null ? reasonId : null]
    .filter((id) => id !== null)
    .join(" ");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cursorRef = useRef<number | null>(null);

  /* "use seed" inserts the word at the cursor, deleting nothing. */
  const insertSeed = () => {
    if (seed === "") {
      return;
    }
    const start = textareaRef.current?.selectionStart ?? cursorRef.current ?? text.length;
    const result = insertSeedAt(text, seed, start);
    onTextChange(result.text);
    cursorRef.current = result.cursor;
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (node !== null) {
        node.focus();
        node.setSelectionRange(result.cursor, result.cursor);
      }
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap">
        <SegmentedControl aria-label="thread form" value={form} onValueChange={(next) => onFormChange(next as Form)}>
          <SegmentedControlIndicator />
          <SegmentedControlItem value="story" casing="none">story</SegmentedControlItem>
          <SegmentedControlItem value="poem" casing="none">poem</SegmentedControlItem>
          <SegmentedControlItem value="lyric" casing="none">lyric</SegmentedControlItem>
          <SegmentedControlItem value="fragment" casing="none">fragment</SegmentedControlItem>
        </SegmentedControl>
      </div>

      <Field
        count={
          title.trim() !== "" ? (
            <span className={cx(titleOver ? "text-danger" : undefined)}>
              {titleCount} / {TITLE_MAX_WORDS} words
            </span>
          ) : undefined
        }
        error={titleError}
      >
        <FieldLabel>title</FieldLabel>
        <Input
          id={titleInputId}
          placeholder="optional, up to 6 words"
          value={title}
          onValueChange={onTitleChange}
          aria-invalid={titleError !== undefined || undefined}
        />
      </Field>

      <div className="flex flex-col gap-2">
        {seed !== "" && wordsLeft > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="font-serif text-title italic text-ink">{seed}</p>
            <Button type="button" variant="quiet" size="sm" onClick={insertSeed}>
              use seed
            </Button>
          </div>
        ) : null}
        <div className="border-b border-rule transition-colors duration-calm ease-ink focus-within:border-rule-strong">
          <Textarea
            ref={textareaRef}
            aria-label="opening stitch"
            placeholder="begin the thread..."
            autosize
            value={text}
            onValueChange={onTextChange}
            onKeyDown={typing.onKeyDown}
            onInput={typing.onInput}
            onSelect={(event) => {
              cursorRef.current = event.currentTarget.selectionStart;
            }}
            aria-describedby={describedBy}
          />
        </div>
        {punctuationOnly ? <ZeroWordsHint id={zeroHintId} /> : null}
        <ThresholdAnnouncer count={count} limit={limit} wordsLeft={wordsLeft} />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <SignatureControl value={signature} onChange={onSignatureChange} penName={penName} />
          <div className="ml-auto">
            <WordCounts id={countsId} count={count} limit={limit} wordsLeft={wordsLeft} />
          </div>
        </div>
        {limitReason !== null ? (
          <p id={reasonId} className="font-mono text-meta text-ink-faint">
            {limitReason}
          </p>
        ) : null}
      </div>
    </div>
  );
}
