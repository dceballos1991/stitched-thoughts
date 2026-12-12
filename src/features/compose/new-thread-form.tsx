"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useStitched } from "@/data/provider";
import { primaryLanguageSubtag, TITLE_MAX_WORDS } from "@/domain/rules";
import type { DailyLine, Form, Signature, Stitch, Thread } from "@/domain/types";
import { languageLabel } from "@/features/reading/format";
import { READBACK_OPEN_EVENT } from "@/features/reading/thread-body";
import {
  Button,
  cx,
  Field,
  FieldLabel,
  Input,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  Textarea,
  Toggle,
} from "@/ui";
import { COMMON_LANGUAGES, TagField } from "./tag-field";
import {
  DailyLineHead,
  DraftBanner,
  ComposerMeter,
  insertSeedAt,
  ReadBackPreview,
  SeedWord,
  signingStatement,
  SignatureControl,
  textUsesSeed,
  ThresholdAnnouncer,
  ZeroWordsHint,
} from "./controls";
import { useTypingSound, useWordLimitSound } from "./sound-hooks";

/** The one option field open under the chips row at a time (ui1). */
export type OptionField = "form" | "title" | "tags" | "language" | "signing";

/** One quiet option chip in the row under the textarea (ui1). */
function OptionChip({
  id,
  active,
  filled,
  label,
  ariaLabel,
  controlsId,
  onToggle,
}: {
  id: string;
  active: boolean;
  filled: boolean;
  label: string;
  ariaLabel: string;
  controlsId: string;
  onToggle: () => void;
}) {
  return (
    <Button
      id={id}
      type="button"
      variant="secondary"
      size="sm"
      aria-expanded={active}
      aria-controls={controlsId}
      aria-label={ariaLabel}
      onClick={onToggle}
      className={cx(
        filled ? "bg-paper-sunken text-ink" : "text-ink-soft",
        active ? "border-ink bg-ink-wash text-ink" : undefined,
      )}
    >
      <span className="wrap-anywhere text-left">{label}</span>
    </Button>
  );
}

/**
 * The fields of the new-thread sheet, words first (idea 3): the sheet opens
 * on the seed and the textarea, focused. Under the textarea a quiet row
 * of option chips — form, title, tags, language, signing — is visible
 * from the start (ui1: the old summary line hid them behind a tap on
 * prose); each chip shows its filled value once set and opens its one
 * field in place. All values are controlled by the caller, so a draft
 * survives closing the sheet. `lang` is the effective language
 * (detected from the opening until the writer picks one; see the
 * caller). When `dailyLine` is given (daily line round, WP2), the
 * head pins above the textarea and joins the read-back typeset.
 */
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
  tags,
  onTagsChange,
  lang,
  onLangChange,
  titleInputId,
  textareaId,
  signatureCarriedOver = false,
  restored = false,
  onDiscardDraft,
  tagInput,
  onTagInputChange,
  tagReason,
  onTagReasonChange,
  tagInputRef,
  openField: openFieldProp,
  onOpenFieldChange,
  dailyLine = null,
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
  /** The opener's 0–3 thread tags, already committed as chips. */
  tags: readonly string[];
  onTagsChange: (tags: string[]) => void;
  /** The effective thread language (BCP-47 primary subtag). */
  lang: string;
  /** Record the writer's own language pick (an override of detection). */
  onLangChange: (lang: string) => void;
  /** Lets the sheet put initial focus on the title field. */
  titleInputId?: string;
  /** Lets the sheet put initial focus on the textarea (words first). */
  textareaId?: string;
  /** True when signing was carried over from the last stitch, untouched here. */
  signatureCarriedOver?: boolean;
  /** True when the opening words were kept aside from an earlier visit. */
  restored?: boolean;
  /** Discard the resting draft (shown only with `restored`). */
  onDiscardDraft?: () => void;
  /** Pending uncommitted tag text (code#2); controlled when given. */
  tagInput?: string;
  onTagInputChange?: (value: string) => void;
  /** Inline tag refusal reason (code#2); controlled when given. */
  tagReason?: string | null;
  onTagReasonChange?: (reason: string | null) => void;
  /** Focus handle for the tag field (a refused publish lands here). */
  tagInputRef?: RefObject<HTMLInputElement | null>;
  /** The option field open under the chips row; controlled when given. */
  openField?: OptionField | null;
  onOpenFieldChange?: (field: OptionField | null) => void;
  /**
   * Today's line this opening continues, when the sheet was opened from
   * the line (daily line round, WP2): the head pins above the textarea,
   * uneditable, and joins the read-back typeset. Its words are never
   * part of `text`, never counted, and never spent from the spool.
   * Null (the ordinary sheet) pins nothing.
   */
  dailyLine?: DailyLine | null;
}) {
  const now = useStitched((state) => state.now);
  const me = useStitched((state) => state.me);
  const typing = useTypingSound();
  useWordLimitSound(count, limit);
  const [internalField, setInternalField] = useState<OptionField | null>(null);
  const openField = openFieldProp !== undefined ? openFieldProp : internalField;
  const setOpenField = (next: OptionField | null) => {
    if (openFieldProp === undefined) setInternalField(next);
    onOpenFieldChange?.(next);
  };
  const toggleField = (field: OptionField) => {
    setOpenField(openField === field ? null : field);
  };
  const [readBack, setReadBack] = useState(false);
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const countsId = `${baseId}-counts`;
  const zeroHintId = `${baseId}-zero-hint`;
  const reasonId = `${baseId}-reason`;
  const dailyLineIdAttr = `${baseId}-daily-line`;
  const pinnedHead = dailyLine !== null && dailyLine.text.trim() !== "" ? dailyLine : null;
  const titleOver = titleCount > TITLE_MAX_WORDS;
  const titlePunctuationOnly = title.trim() !== "" && titleCount === 0;
  const titleError = titleOver
    ? "titles are up to 6 words."
    : titlePunctuationOnly
      ? "words need a letter or a number."
      : undefined;
  const punctuationOnly = text.trim() !== "" && count === 0;
  const describedBy = [
    countsId,
    punctuationOnly ? zeroHintId : null,
    limitReason !== null ? reasonId : null,
    pinnedHead !== null ? dailyLineIdAttr : null,
  ]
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

  /* The chips row (ui1): every option named from the start, its filled
     value in place once set. The detected language rides its chip as
     the words change (flows#6), before anything is opened. */
  const langPrimary = primaryLanguageSubtag(lang);
  const langKnown = langPrimary !== "" && langPrimary !== "und";
  const optionId = (field: OptionField) => `${baseId}-opt-${field}`;
  const chipId = (field: OptionField) => `${baseId}-chip-${field}`;
  const fieldRegionRef = useRef<HTMLDivElement | null>(null);

  /* Opening a chip lands focus in its field (the refused-publish path
     focuses the tag input itself; this covers ordinary chip taps). */
  useEffect(() => {
    if (openField === null) {
      return;
    }
    const region = fieldRegionRef.current;
    if (region === null) {
      return;
    }
    let target: HTMLElement | null = null;
    if (openField === "title" && titleInputId !== undefined) {
      target = document.getElementById(titleInputId);
    } else if (openField === "tags" && tagInputRef?.current) {
      target = tagInputRef.current;
    } else if (openField === "tags") {
      target = region.querySelector<HTMLElement>("input:not([disabled])");
    } else {
      target = region.querySelector<HTMLElement>("button:not([disabled])");
    }
    target?.focus();
  }, [openField, tagInputRef, titleInputId]);

  const langCodes = langKnown && !COMMON_LANGUAGES.includes(langPrimary)
    ? [langPrimary, ...COMMON_LANGUAGES]
    : [...COMMON_LANGUAGES];
  const langItems = langCodes.map((code) => ({ value: code, label: languageLabel(code) }));

  /* Read back (idea 4): the opening stitch typeset as readers will see it. */
  const openingStitch: Stitch = {
    id: "draft-opening",
    threadId: "draft-new-thread",
    parentStitchId: null,
    hand: "hand-readback-new",
    signature,
    penName: signature === "named" ? penName || null : null,
    isMine: true,
    ...(signature === "named" && me?.handMark ? { handMark: me.handMark } : {}),
    text: text.trim(),
    createdAt: now,
  };
  const previewThread: Thread = {
    id: "draft-new-thread",
    form,
    title: title.trim() === "" ? null : title.trim(),
    seed: textUsesSeed(text, seed) ? seed : null,
    tags: [...tags],
    lang,
    dailyLineId: pinnedHead?.id ?? null,
    dailyLineHead: pinnedHead?.text ?? null,
    createdAt: now,
    knottedAt: null,
    keptByMe: false,
    stitches: count > 0 ? [openingStitch] : [],
    strands:
      count > 0
        ? [{ endStitchId: openingStitch.id, length: 1, knotted: false }]
        : [],
  };

  const optionChips: { field: OptionField; label: string; filled: boolean; ariaLabel: string }[] = [
    {
      field: "form",
      label: form,
      filled: true,
      ariaLabel: `form: ${form}. ${openField === "form" ? "hide the form." : "change the form."}`,
    },
    {
      field: "title",
      label: title.trim() === "" ? "title" : title.trim(),
      filled: title.trim() !== "",
      ariaLabel:
        title.trim() === ""
          ? `title, none yet. ${openField === "title" ? "hide." : "add a title."}`
          : `title: ${title.trim()}. ${openField === "title" ? "hide." : "change."}`,
    },
    {
      field: "tags",
      label: tags.length === 0 ? "tags" : tags.map((tag) => `#${tag}`).join(", "),
      filled: tags.length > 0,
      ariaLabel:
        tags.length === 0
          ? `tags, none yet. ${openField === "tags" ? "hide." : "add tags."}`
          : `tags: ${tags.map((tag) => `#${tag}`).join(", ")}. ${openField === "tags" ? "hide." : "change."}`,
    },
    {
      field: "language",
      label: langKnown ? languageLabel(lang) : "language · not detected",
      filled: langKnown,
      ariaLabel: langKnown
        ? `language: ${languageLabel(lang)}. ${openField === "language" ? "hide." : "change."}`
        : `language, not detected. ${openField === "language" ? "hide." : "change."}`,
    },
    {
      field: "signing",
      /* The chip carries the pen name alone (ux-thread F26); the full
         statement rides the aria-label and the open field. */
      label: signature === "named" && penName.trim() !== "" ? penName.trim() : "anonymous",
      filled: signature === "named" && penName.trim() !== "",
      ariaLabel: `${signingStatement({ signature, penName, carriedOver: signatureCarriedOver })} ${openField === "signing" ? "hide signing." : "change signing."}`,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {restored && onDiscardDraft !== undefined ? <DraftBanner onDiscard={onDiscardDraft} /> : null}

      {readBack ? (
        /* Read back (code#6): a static typeset preview under its title —
           no knots, notes or actions on the unpublished opening. */
        <div className="flex flex-col gap-2">
          <p className="font-mono text-meta text-ink-soft">once added, a stitch stays. short is fine.</p>
          {previewThread.title !== null ? (
            <p className="font-serif text-title text-ink">{previewThread.title}</p>
          ) : null}
          {pinnedHead !== null ? <DailyLineHead text={pinnedHead.text} /> : null}
          <ReadBackPreview stitches={previewThread.stitches} form={form} />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {pinnedHead !== null ? <DailyLineHead id={dailyLineIdAttr} text={pinnedHead.text} /> : null}
          {seed !== "" && wordsLeft > 0 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <SeedWord seed={seed} className="font-serif text-title italic text-ink" />
              <Button type="button" variant="quiet" size="sm" onClick={insertSeed}>
                use seed
              </Button>
            </div>
          ) : null}
          <div className="border-b border-rule transition-colors duration-calm ease-ink focus-within:border-ink">
            <Textarea
              id={textareaId}
              ref={textareaRef}
              aria-label="opening stitch"
              placeholder="begin the thread..."
              className="focus:placeholder:text-ink"
              rows={2}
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
        </div>
      )}
      <ThresholdAnnouncer count={count} limit={limit} wordsLeft={wordsLeft} />

      <div className="flex flex-wrap gap-2" role="group" aria-label="thread options">
        {optionChips.map((chip) => (
          <OptionChip
            key={chip.field}
            id={chipId(chip.field)}
            active={openField === chip.field}
            filled={chip.filled}
            label={chip.label}
            ariaLabel={chip.ariaLabel}
            controlsId={optionId(chip.field)}
            onToggle={() => toggleField(chip.field)}
          />
        ))}
      </div>

      {openField !== null ? (
        <div ref={fieldRegionRef} id={optionId(openField)} className="flex flex-col gap-4">
          {openField === "form" ? (
            <div className="flex flex-wrap">
              <SegmentedControl aria-label="thread form" value={form} onValueChange={(next) => onFormChange(next as Form)}>
                <SegmentedControlIndicator />
                <SegmentedControlItem value="story" casing="none">story</SegmentedControlItem>
                <SegmentedControlItem value="poem" casing="none">poem</SegmentedControlItem>
                <SegmentedControlItem value="lyric" casing="none">lyric</SegmentedControlItem>
                <SegmentedControlItem value="fragment" casing="none">fragment</SegmentedControlItem>
              </SegmentedControl>
            </div>
          ) : null}

          {openField === "title" ? (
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
          ) : null}

          {openField === "tags" ? (
            <TagField
              tags={tags}
              onTagsChange={onTagsChange}
              input={tagInput}
              onInputChange={onTagInputChange}
              reason={tagReason}
              onReasonChange={onTagReasonChange}
              inputRef={tagInputRef}
            />
          ) : null}

          {openField === "language" ? (
            <Field>
              {/* The open chip is the label (F-30); the Select keeps an
                  sr-only label for assistive tech. */}
              <span className="sr-only">
                <FieldLabel>language</FieldLabel>
              </span>
              <Select
                value={langKnown ? langPrimary : null}
                placeholder="not detected yet"
                items={langItems}
                onValueChange={(next) => {
                  if (next !== null) {
                    onLangChange(next);
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                  <ChevronDown className="size-4 shrink-0 text-ink-soft" strokeWidth={1.25} aria-hidden="true" />
                </SelectTrigger>
                <SelectContent>
                  {langItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                      <SelectItemIndicator>
                        <Check className="size-4" strokeWidth={1.25} aria-hidden="true" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}

          {openField === "signing" ? (
            <div className="flex flex-col gap-2">
              {penName.trim() === "" ? (
                <p className="font-mono text-meta text-ink-soft">signing asks for a pen name at publish.</p>
              ) : (
                <>
                  <p className="font-mono text-meta text-ink-soft">
                    {signingStatement({ signature, penName, carriedOver: signatureCarriedOver })}
                  </p>
                  <SignatureControl value={signature} onChange={onSignatureChange} penName={penName} />
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {count > 0 || readBack ? (
            <Toggle
              pressed={readBack}
              className="shrink-0"
              onPressedChange={(next) => {
                setReadBack(next);
                if (next) {
                  window.dispatchEvent(new Event(READBACK_OPEN_EVENT));
                } else {
                  requestAnimationFrame(() => textareaRef.current?.focus());
                }
              }}
            >
              read it back
            </Toggle>
          ) : null}
          <div className="ml-auto">
            <span id={countsId}>
              <ComposerMeter text={text} />
            </span>
          </div>
        </div>
        {limitReason !== null ? (
          <p id={reasonId} className="font-mono text-meta text-ink-soft">
            {limitReason}
          </p>
        ) : null}
      </div>
    </div>
  );
}
