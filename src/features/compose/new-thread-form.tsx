"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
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
  FloatTextarea,
  FLOAT_MAX_STAGGER,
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
  Toggle,
  isFloatWhitespace,
  segmentFloatWords,
  segmentGraphemes,
  useFloatMarks,
  useMediaQuery,
} from "@/ui";
import { COMMON_LANGUAGES, TagField } from "./tag-field";
import {
  ClearButton,
  DailyLineHead,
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

/** The one option field open under the chips row at a time (ui1).
 *  Title is not among them (wave 2, W7): its field always stands in
 *  the sheet, labelled "title (optional).". */
export type OptionField = "form" | "tags" | "language" | "signing";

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
  onClearDraft,
  tagInput,
  onTagInputChange,
  tagReason,
  onTagReasonChange,
  tagInputRef,
  openField: openFieldProp,
  onOpenFieldChange,
  dailyLine = null,
  footerActions,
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
  /** Clear the whole sheet (wave 2, W6): the quiet "clear." beside the input. */
  onClearDraft?: () => void;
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
  /**
   * The actions (cancel, publish) standing on the right of the docked
   * footer row, beside the meter on its left (wave 4 sheets pattern).
   * The sheet owner passes them here so meter and actions share one
   * row under one hairline.
   */
  footerActions?: ReactNode;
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
  /* The pinned-line surface (wave 2, W8) is contenteditable: today's
     line stands as its literal first sentence, not editable, and the
     caret continues right after it. The draft text itself never
     includes the head, so counts and publishing are unchanged. */
  const editableRef = useRef<HTMLSpanElement | null>(null);
  const pendingCaretRef = useRef<number | null>(null);
  /* Typewriter float on the writer's own typing (wave 2b): the plain
     path mirror-paints through FloatTextarea; the pinned-head path is
     contentEditable (wave 2, W8), so its fresh graphemes are wrapped
     in float spans in the DOM after each edit instead (below). Both
     stay off under reduced motion and while composing (the native
     composition owns the text until it commits). */
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [composing, setComposing] = useState(false);
  const floatMarks = useFloatMarks(text, composing || readBack);
  const lastFloatSigRef = useRef("");
  /* The seed insert's own text: its graphemes take the seed wash
     (highlightSeedInEditable) instead of floating, and a rewrite for
     that exact text would wipe the wash — skip it once. */
  const suppressFloatTextRef = useRef<string | null>(null);
  const editableForRef = useRef<string | null>(null);
  const [seedFlash, setSeedFlash] = useState(false);
  const seedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seedMarkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (seedFlashTimerRef.current !== null) {
        clearTimeout(seedFlashTimerRef.current);
      }
      if (seedMarkTimerRef.current !== null) {
        clearTimeout(seedMarkTimerRef.current);
      }
    };
  }, []);

  const readEditable = (): string =>
    (editableRef.current?.textContent ?? "").replace(/\r\n?/g, "\n");

  const trackEditableCaret = () => {
    const node = editableRef.current;
    if (node === null) {
      return;
    }
    const sel = window.getSelection();
    if (sel === null || sel.rangeCount === 0 || sel.anchorNode === null || !node.contains(sel.anchorNode)) {
      return;
    }
    const range = sel.getRangeAt(0).cloneRange();
    range.selectNodeContents(node);
    range.setEnd(sel.anchorNode, sel.anchorOffset);
    cursorRef.current = range.toString().length;
  };

  /** The DOM range covering draft offsets [start, end) in a text root. */
  const rangeForOffsets = useCallback((root: HTMLElement, start: number, end: number): Range | null => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let current = walker.nextNode() as Text | null;
    let lastText: Text | null = null;
    let startNode: Text | null = null;
    let startOff = 0;
    let endNode: Text | null = null;
    let endOff = 0;
    while (current !== null) {
      lastText = current;
      if (startNode === null && start <= seen + current.length) {
        startNode = current;
        startOff = Math.max(0, start - seen);
      }
      if (endNode === null && end <= seen + current.length) {
        endNode = current;
        endOff = Math.max(0, end - seen);
      }
      seen += current.length;
      current = walker.nextNode() as Text | null;
    }
    if (lastText === null) {
      return null;
    }
    const range = document.createRange();
    range.setStart(startNode ?? lastText, startNode !== null ? startOff : lastText.length);
    range.setEnd(endNode ?? lastText, endNode !== null ? endOff : lastText.length);
    return range;
  }, []);

  const rangeCollapseToRootEnd = useCallback((root: HTMLElement, sel: Selection) => {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }, []);

  const placeCaretIn = useCallback(
    (root: HTMLElement, offset: number) => {
      const sel = window.getSelection();
      if (sel === null) {
        return;
      }
      const range = rangeForOffsets(root, offset, offset);
      if (range === null) {
        rangeCollapseToRootEnd(root, sel);
        return;
      }
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    },
    [rangeCollapseToRootEnd, rangeForOffsets],
  );

  const caretOffsetIn = (root: HTMLElement): number | null => {
    const sel = window.getSelection();
    if (sel === null || sel.rangeCount === 0 || sel.anchorNode === null || !root.contains(sel.anchorNode)) {
      return null;
    }
    const range = sel.getRangeAt(0).cloneRange();
    range.selectNodeContents(root);
    range.setEnd(sel.anchorNode, sel.anchorOffset);
    return range.toString().length;
  };

  /** Wrap the just-inserted seed in a brief wash, then unwrap it (W8). */
  const highlightSeedInEditable = (root: HTMLElement, start: number, end: number) => {
    try {
      const range = rangeForOffsets(root, start, end);
      if (range === null || range.toString() === "") {
        return;
      }
      const mark = document.createElement("mark");
      mark.setAttribute("data-seed-highlight", "");
      mark.className =
        "rounded-xs bg-ink-wash text-inherit underline decoration-rule-strong underline-offset-4";
      range.surroundContents(mark);
      if (seedMarkTimerRef.current !== null) {
        clearTimeout(seedMarkTimerRef.current);
      }
      seedMarkTimerRef.current = setTimeout(() => {
        if (mark.isConnected) {
          mark.replaceWith(document.createTextNode(mark.textContent ?? ""));
          root.normalize();
        }
      }, 1400);
    } catch {
      // The range spans soft breaks: the seed-row flash still shows.
    }
  };

  /** Insert plain text at the editable caret (paste and Enter paths). */
  const insertTextInEditable = (value: string) => {
    const node = editableRef.current;
    if (node === null || value === "") {
      return;
    }
    node.focus();
    const sel = window.getSelection();
    if (sel === null || sel.rangeCount === 0 || !node.contains(sel.anchorNode)) {
      placeCaretIn(node, node.textContent?.length ?? 0);
    }
    const selection = window.getSelection();
    if (selection === null || selection.rangeCount === 0) {
      return;
    }
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(value);
    range.insertNode(textNode);
    const after = document.createRange();
    after.setStartAfter(textNode);
    after.collapse(true);
    selection.removeAllRanges();
    selection.addRange(after);
    node.normalize();
    const next = readEditable();
    if (next !== text) {
      onTextChange(next);
    }
    trackEditableCaret();
  };

  const focusComposerAtEnd = () => {
    requestAnimationFrame(() => {
      const editable = editableRef.current;
      if (editable !== null) {
        editable.focus();
        placeCaretIn(editable, editable.textContent?.length ?? 0);
        return;
      }
      textareaRef.current?.focus();
    });
  };

  /* Keep the editable surface in step with the controlled draft (only
     ever written when they differ, so typing never loses its caret),
     and land a pending caret (seed insert, undo, first mount) after
     the head. First mount continues right after the head sentence. */
  useEffect(() => {
    if (pinnedHead === null) {
      return;
    }
    const node = editableRef.current;
    if (node === null) {
      return;
    }
    if ((node.textContent ?? "") !== text) {
      node.textContent = text;
    }
    if (editableForRef.current !== pinnedHead.id) {
      editableForRef.current = pinnedHead.id;
      pendingCaretRef.current = text.length;
    }
    if (pendingCaretRef.current !== null) {
      placeCaretIn(node, pendingCaretRef.current);
      pendingCaretRef.current = null;
    }
  }, [pinnedHead, placeCaretIn, readBack, text]);

  /* Float the pinned path's fresh graphemes: rebuild the editable's
     nodes with the marked graphemes wrapped in float spans (the same
     marks FloatTextarea mirror-paints), then put the caret back where
     the writer left it (cursorRef, tracked on input/select). Runs
     after the sync effect above, so the spans' text still reads as
     `text` and the sync never wipes them mid-flight; settled spans
     rest until the next edit replaces the nodes wholesale. Skipped
     while composing, in read-back, and under reduced motion (the
     hook never marks then either). */
  useEffect(() => {
    if (pinnedHead === null || readBack || reducedMotion || composing) {
      return;
    }
    if (suppressFloatTextRef.current !== null && suppressFloatTextRef.current === text) {
      /* Hold the suppression until the marks for this text actually
         land (the hook settles them a commit later); consuming it on
         the empty-marks commit would let the next one rewrite. */
      if (floatMarks.size > 0) {
        suppressFloatTextRef.current = null;
        lastFloatSigRef.current = "";
      }
      return;
    }
    if (floatMarks.size === 0) {
      lastFloatSigRef.current = "";
      return;
    }
    const node = editableRef.current;
    if (node === null) {
      return;
    }
    const sig = `${text.length}|${[...floatMarks.entries()].map(([i, m]) => `${i}:${m.id}`).join(",")}`;
    if (sig === lastFloatSigRef.current) {
      return;
    }
    lastFloatSigRef.current = sig;
    const frag = document.createDocumentFragment();
    /* Same word units FloatGlyphs renders in the mirror (see
       segmentFloatWords): each word holding a mark sits whole in one
       inline-block nowrap wrapper, so the editable's lines break only
       between words while the caret offsets walk straight through the
       wrapper's text nodes unchanged. */
    for (const segment of segmentFloatWords(segmentGraphemes(text), floatMarks)) {
      if (segment.kind === "text") {
        frag.appendChild(document.createTextNode(segment.text));
        continue;
      }
      const word = document.createElement("span");
      word.setAttribute("data-float-word", "");
      word.className = "inline-block whitespace-nowrap";
      let settled = "";
      const flushWord = () => {
        if (settled !== "") {
          word.appendChild(document.createTextNode(settled));
          settled = "";
        }
      };
      segment.graphemes.forEach((grapheme, offset) => {
        const mark = floatMarks.get(segment.start + offset);
        if (mark !== undefined && !isFloatWhitespace(grapheme)) {
          flushWord();
          const span = document.createElement("span");
          span.setAttribute("data-float-char", "");
          span.setAttribute("data-float-i", String(Math.min(mark.order, FLOAT_MAX_STAGGER)));
          span.textContent = grapheme;
          word.appendChild(span);
        } else {
          settled += grapheme;
        }
      });
      flushWord();
      frag.appendChild(word);
    }
    node.replaceChildren(frag);
    if (document.activeElement === node) {
      placeCaretIn(node, Math.min(cursorRef.current ?? text.length, text.length));
    }
  }, [pinnedHead, readBack, reducedMotion, composing, floatMarks, text, placeCaretIn]);

  /* "use seed" inserts the word at the caret, deleting nothing — one
     tap, with the inserted word briefly washed (W8). */
  const insertSeed = () => {
    if (seed === "") {
      return;
    }
    const editable = editableRef.current;
    const start =
      pinnedHead !== null && editable !== null
        ? (caretOffsetIn(editable) ?? cursorRef.current ?? text.length)
        : (textareaRef.current?.selectionStart ?? cursorRef.current ?? text.length);
    const result = insertSeedAt(text, seed, start);
    suppressFloatTextRef.current = result.text;
    onTextChange(result.text);
    cursorRef.current = result.cursor;
    pendingCaretRef.current = result.cursor;
    setSeedFlash(true);
    if (seedFlashTimerRef.current !== null) {
      clearTimeout(seedFlashTimerRef.current);
    }
    seedFlashTimerRef.current = setTimeout(() => setSeedFlash(false), 1400);
    requestAnimationFrame(() => {
      const node = editableRef.current;
      if (pinnedHead !== null && node !== null) {
        node.focus();
        placeCaretIn(node, result.cursor);
        highlightSeedInEditable(node, result.cursor - seed.length, result.cursor);
        return;
      }
      const textarea = textareaRef.current;
      if (textarea !== null) {
        textarea.focus();
        textarea.setSelectionRange(result.cursor, result.cursor);
      }
    });
  };

  const handleEditableInput = () => {
    const next = readEditable();
    if (next !== text) {
      onTextChange(next);
    }
    trackEditableCaret();
  };

  const handleEditableKeyDown = (event: React.KeyboardEvent<HTMLSpanElement>) => {
    typing.onKeyDown(event as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
    if (event.key === "Enter") {
      event.preventDefault();
      insertTextInEditable("\n");
    }
  };

  const handleEditablePaste = (event: React.ClipboardEvent<HTMLSpanElement>) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    insertTextInEditable(pasted);
  };

  /* A tap on the head or the placeholder still lands in the writing,
     at its end — the head itself can never take the caret. */
  const handleComposerSurfaceClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const editable = editableRef.current;
    if (editable === null) {
      return;
    }
    if (event.target instanceof Node && editable.contains(event.target)) {
      return;
    }
    editable.focus();
    placeCaretIn(editable, editable.textContent?.length ?? 0);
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
    if (openField === "tags" && tagInputRef?.current) {
      target = tagInputRef.current;
    } else if (openField === "tags") {
      target = region.querySelector<HTMLElement>("input:not([disabled])");
    } else {
      target = region.querySelector<HTMLElement>("button:not([disabled])");
    }
    target?.focus();
    /* The opened field scrolls into view above the docked footer
       (audit N8), so a keyboard-height sheet never buries it. */
    region.scrollIntoView({ block: "nearest" });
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
      label: langKnown ? languageLabel(lang) : "language",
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

  const handleClear = () => {
    setReadBack(false);
    onClearDraft?.();
    focusComposerAtEnd();
  };

  const handlePreviewToggle = (next: boolean) => {
    setReadBack(next);
    if (next) {
      window.dispatchEvent(new Event(READBACK_OPEN_EVENT));
    } else {
      focusComposerAtEnd();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {readBack ? (
        /* Preview in the thread: a static typeset preview under its
           title — no knots, notes or actions on the unpublished opening. */
        <div className="flex flex-col gap-3">
          <p className="font-mono text-meta text-ink-soft">once added, a stitch stays. short is fine.</p>
          {previewThread.title !== null ? (
            <p className="font-serif text-title text-ink">{previewThread.title}</p>
          ) : null}
          {pinnedHead !== null ? <DailyLineHead text={pinnedHead.text} /> : null}
          <ReadBackPreview stitches={previewThread.stitches} form={form} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {seed !== "" && wordsLeft > 0 ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span
                data-seed-flash={seedFlash ? "" : undefined}
                className={cx(
                  "-mx-1 rounded-xs px-1 transition-colors duration-calm ease-ink",
                  seedFlash ? "bg-ink-wash" : undefined,
                )}
              >
                <SeedWord seed={seed} className="font-serif text-title italic text-ink" />
              </span>
              <Button type="button" variant="secondary" size="sm" onClick={insertSeed}>
                use seed
              </Button>
            </div>
          ) : null}
          {pinnedHead !== null ? (
            <div
              className="border-b border-rule transition-colors duration-calm ease-ink focus-within:border-rule-strong"
              onClick={handleComposerSurfaceClick}
            >
              <div className="min-h-24 font-serif text-piece whitespace-pre-line wrap-anywhere text-ink">
                <span
                  id={dailyLineIdAttr}
                  data-daily-line-head-inline=""
                  contentEditable={false}
                  className="mr-1 italic text-ink-soft"
                >
                  {pinnedHead.text}{" "}
                </span>
                <span
                  ref={editableRef}
                  id={textareaId}
                  data-composer-editable=""
                  contentEditable
                  suppressContentEditableWarning
                  role="textbox"
                  aria-multiline="true"
                  aria-label="opening stitch"
                  aria-describedby={describedBy}
                  className="outline-none"
                  onInput={handleEditableInput}
                  onKeyDown={handleEditableKeyDown}
                  onPaste={handleEditablePaste}
                  onCompositionStart={() => setComposing(true)}
                  onCompositionEnd={() => setComposing(false)}
                  onSelect={trackEditableCaret}
                  onKeyUp={trackEditableCaret}
                  onClick={trackEditableCaret}
                />
                {text === "" ? (
                  <span contentEditable={false} aria-hidden="true" className="italic text-ink-faint">
                    begin the thread...
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="border-b border-rule transition-colors duration-calm ease-ink focus-within:border-ink">
              <FloatTextarea
                id={textareaId}
                ref={textareaRef}
                aria-label="opening stitch"
                placeholder="begin the thread..."
                className="focus:placeholder:text-ink"
                rows={3}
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
          )}
          {punctuationOnly ? <ZeroWordsHint id={zeroHintId} /> : null}
        </div>
      )}
      <ThresholdAnnouncer count={count} limit={limit} wordsLeft={wordsLeft} />

      <div className="flex flex-wrap items-center justify-start gap-x-4 gap-y-2">
        {onClearDraft !== undefined ? <ClearButton onClear={handleClear} /> : <span aria-hidden="true" />}
        <Toggle
          pressed={readBack}
          disabled={count === 0 && !readBack}
          className="-mx-3 shrink-0"
          onPressedChange={handlePreviewToggle}
        >
          preview in the thread.
        </Toggle>
      </div>

      {readBack ? null : (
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
          <FieldLabel>title (optional).</FieldLabel>
          <Input
            id={titleInputId}
            placeholder="up to 6 words"
            value={title}
            onValueChange={onTitleChange}
            aria-invalid={titleError !== undefined || undefined}
          />
        </Field>
      )}

      {/* The chips row and the field it opens are one group (audit
          F13): 8px within, the root gap-4 between groups. */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-x-2 gap-y-3" role="group" aria-label="thread options">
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
            <div className="flex flex-col gap-3">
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
      </div>

      {/* Shared footer pattern (wave 4 sheets): one row under a
          hairline aligned with the sheet text column — meter left,
          actions right — docked to the sheet foot above the
          keyboard (sticky). -mb-6 -bottom-6 drops the dock through
          the sheet's own pb-safe-6 so pb-safe-4 owns the bottom air
          and no strip of scrolling content peeks below it. The
          stitch composer footer mirrors these classes. */}
      <div className="sticky -bottom-6 z-10 -mb-6 border-t border-rule bg-paper-raised pt-4 pb-safe-4">
        <div className="flex items-center gap-x-3">
          <span id={countsId}>
            <ComposerMeter text={text} compact />
          </span>
          {footerActions !== undefined ? (
            <div className="ml-auto flex shrink-0 items-center gap-3">{footerActions}</div>
          ) : null}
        </div>
        {limitReason !== null ? (
          <p id={reasonId} className="mt-3 font-mono text-meta text-ink-soft">
            {limitReason}
          </p>
        ) : null}
      </div>
    </div>
  );
}
