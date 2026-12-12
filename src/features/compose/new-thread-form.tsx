"use client";

import { TITLE_MAX_WORDS } from "@/domain/rules";
import type { Form, Signature } from "@/domain/types";
import {
  cx,
  Field,
  FieldLabel,
  Input,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Textarea,
  Toggle,
} from "@/ui";
import { SignatureControl, WordCounts, ZeroWordsHint } from "./controls";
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
  useSeed,
  onUseSeedChange,
  count,
  limit,
  limitReason,
  wordsLeft,
  signature,
  onSignatureChange,
  penName,
}: {
  form: Form;
  onFormChange: (form: Form) => void;
  title: string;
  onTitleChange: (title: string) => void;
  titleCount: number;
  text: string;
  onTextChange: (text: string) => void;
  seed: string;
  useSeed: boolean;
  onUseSeedChange: (useSeed: boolean) => void;
  count: number;
  limit: number;
  limitReason: string | null;
  wordsLeft: number;
  signature: Signature;
  onSignatureChange: (signature: Signature) => void;
  penName: string;
}) {
  const typing = useTypingSound();
  useWordLimitSound(count, limit);
  const titleOver = titleCount > TITLE_MAX_WORDS;
  const titlePunctuationOnly = title.trim() !== "" && titleCount === 0;
  const titleError = titleOver
    ? "Titles are up to 6 words."
    : titlePunctuationOnly
      ? "words need a letter or a number"
      : undefined;
  const punctuationOnly = text.trim() !== "" && count === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap">
        <SegmentedControl aria-label="Form" value={form} onValueChange={(next) => onFormChange(next as Form)}>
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
          placeholder="optional, up to 6 words"
          value={title}
          onValueChange={onTitleChange}
          aria-invalid={titleError !== undefined || undefined}
        />
      </Field>

      <div className="flex flex-col gap-2">
        {seed !== "" ? (
          <div className="flex flex-col items-start gap-2">
            <Toggle pressed={useSeed} onPressedChange={onUseSeedChange}>
              use today&apos;s seed
            </Toggle>
            {useSeed ? (
              <p className="font-serif text-title italic text-ink">{seed}</p>
            ) : null}
          </div>
        ) : null}
        <Textarea
          aria-label="Opening stitch"
          placeholder="begin the thread..."
          autosize
          value={text}
          onValueChange={onTextChange}
          onKeyDown={typing.onKeyDown}
        />
        {punctuationOnly ? <ZeroWordsHint /> : null}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <SignatureControl value={signature} onChange={onSignatureChange} penName={penName} />
          <div className="ml-auto">
            <WordCounts count={count} limit={limit} wordsLeft={wordsLeft} />
          </div>
        </div>
        {limitReason !== null ? <p className="font-mono text-meta text-ink-faint">{limitReason}</p> : null}
      </div>
    </div>
  );
}
