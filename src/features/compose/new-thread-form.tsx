"use client";

import type { Form, Signature } from "@/domain/types";
import {
  Field,
  FieldLabel,
  Input,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Textarea,
} from "@/ui";
import { SeedHint, SignatureControl, WordCounts } from "./controls";

/** The fields of the new-thread sheet. All values are controlled by the caller, so a draft survives closing the sheet. */
export function NewThreadForm({
  form,
  onFormChange,
  title,
  onTitleChange,
  titleOver,
  text,
  onTextChange,
  seed,
  count,
  wordsLeft,
  signature,
  onSignatureChange,
  penName,
}: {
  form: Form;
  onFormChange: (form: Form) => void;
  title: string;
  onTitleChange: (title: string) => void;
  titleOver: boolean;
  text: string;
  onTextChange: (text: string) => void;
  seed: string;
  count: number;
  wordsLeft: number;
  signature: Signature;
  onSignatureChange: (signature: Signature) => void;
  penName: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap">
        <SegmentedControl aria-label="Form" value={form} onValueChange={(next) => onFormChange(next as Form)}>
          <SegmentedControlIndicator />
          <SegmentedControlItem value="story">story</SegmentedControlItem>
          <SegmentedControlItem value="poem">poem</SegmentedControlItem>
          <SegmentedControlItem value="lyric">lyric</SegmentedControlItem>
          <SegmentedControlItem value="fragment">fragment</SegmentedControlItem>
        </SegmentedControl>
      </div>

      <Field>
        <FieldLabel>Title</FieldLabel>
        <Input
          placeholder="title (optional, up to 6 words)"
          value={title}
          onValueChange={onTitleChange}
          aria-invalid={titleOver || undefined}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <Textarea
          aria-label="Opening stitch"
          placeholder="begin the thread…"
          rows={4}
          value={text}
          onValueChange={onTextChange}
        />
        <SeedHint seed={seed} />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <SignatureControl value={signature} onChange={onSignatureChange} penName={penName} />
        <div className="ml-auto">
          <WordCounts count={count} wordsLeft={wordsLeft} />
        </div>
      </div>
    </div>
  );
}
