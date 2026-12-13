"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { X } from "lucide-react";
import { useClient } from "@/data/provider";
import { normalizeTag, TAG_MAX } from "@/domain/rules";
import { Field, FieldLabel, Input, cx } from "@/ui";

/** Inline reasons when a tag cannot be added (round 3, decision 2). */
export const TAG_INVALID_COPY = "a tag is up to 24 letters, numbers, spaces or hyphens.";
export const TAG_DUPLICATE_COPY = "that tag is already there.";
export const TAG_TOO_MANY_COPY = `up to ${TAG_MAX} tags.`;

/** Languages the opener can pick from when the detected one is wrong (round 3, decision 3). */
export const COMMON_LANGUAGES: readonly string[] = [
  "en",
  "es",
  "fr",
  "pt",
  "de",
  "it",
  "nl",
  "ca",
  "zh",
  "ja",
  "ko",
  "ru",
  "el",
  "ar",
  "he",
  "hi",
  "th",
  "pl",
  "tr",
  "uk",
  "vi",
  "id",
  "sv",
  "cs",
];

/** How long typing settles before tag suggestions are asked for. */
export const TAG_SUGGEST_DEBOUNCE_MS = 180;

type AddResult = { tags: string[]; reason: string | null };

/** Try one raw tag against the chips already there; the first problem found is the reason shown. Exported for the publish/draft commit of pending text (code#2). */
export function tryAddTag(tags: readonly string[], raw: string): AddResult {
  if (raw.trim() === "") {
    return { tags: [...tags], reason: null };
  }
  const tag = normalizeTag(raw);
  if (tag === null) {
    return { tags: [...tags], reason: TAG_INVALID_COPY };
  }
  if (tags.includes(tag)) {
    return { tags: [...tags], reason: TAG_DUPLICATE_COPY };
  }
  if (tags.length >= TAG_MAX) {
    return { tags: [...tags], reason: TAG_TOO_MANY_COPY };
  }
  return { tags: [...tags, tag], reason: null };
}

/**
 * The opener's tag field (round 3, decision 2): type, then Enter or a
 * comma commits a chip; Backspace on an empty field removes the last
 * chip. Existing spellings arrive from `client.suggestTags` as a quiet
 * combobox listbox — arrows move, Enter picks, Escape settles. At most
 * TAG_MAX chips; every refusal says why, inline, under the field. The
 * caller may own the pending text (code#2) so publish and draft saves
 * can commit it with the same `tryAddTag` validation.
 */
export function TagField({
  tags,
  onTagsChange,
  input: inputProp,
  onInputChange,
  reason: reasonProp,
  onReasonChange,
  inputRef: inputRefProp,
}: {
  tags: readonly string[];
  onTagsChange: (tags: string[]) => void;
  /** Pending uncommitted text; controlled when given, field-local otherwise (code#2: the caller commits it on publish/draft save). */
  input?: string;
  onInputChange?: (value: string) => void;
  /** The inline refusal reason; controlled when given, field-local otherwise. */
  reason?: string | null;
  onReasonChange?: (reason: string | null) => void;
  /** Focus handle for the caller (a refused publish lands focus here). */
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const client = useClient();
  const [internalInput, setInternalInput] = useState("");
  const [internalReason, setInternalReason] = useState<string | null>(null);
  const input = inputProp !== undefined ? inputProp : internalInput;
  const reason = reasonProp !== undefined ? reasonProp : internalReason;
  const setInput = (next: string) => {
    if (inputProp === undefined) setInternalInput(next);
    onInputChange?.(next);
  };
  const setReason = (next: string | null) => {
    if (reasonProp === undefined) setInternalReason(next);
    onReasonChange?.(next);
  };
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = inputRefProp ?? localInputRef;
  const fetchSeqRef = useRef(0);
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const listboxId = `${baseId}-tag-suggestions`;
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const visible = suggestions.filter((suggestion) => !tags.includes(suggestion));
  const listOpen = open && visible.length > 0 && input.trim() !== "";

  /* Ask for suggestions a breath after typing settles; stale answers
     (typed past, or the field cleared) never land. */
  useEffect(() => {
    const prefix = input.trim().replace(/^#+/u, "").toLowerCase();
    if (prefix === "") {
      /* Nothing to suggest; the list closes by derivation (input empty
         above) and any in-flight answer is dropped by the sequence. */
      fetchSeqRef.current += 1;
      return;
    }
    const seq = fetchSeqRef.current + 1;
    fetchSeqRef.current = seq;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const found = await client.suggestTags(prefix);
          if (fetchSeqRef.current !== seq) {
            return;
          }
          setSuggestions(found);
          setActive(-1);
          /* code#15: a late answer never reopens the list under a field
             that no longer has focus (blur/Escape also bump the sequence). */
          setOpen(found.length > 0 && document.activeElement === inputRef.current);
        } catch {
          if (fetchSeqRef.current === seq) {
            setSuggestions([]);
            setOpen(false);
          }
        }
      })();
    }, TAG_SUGGEST_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [client, input, inputRef]);

  const commit = (raw: string): boolean => {
    const result = tryAddTag(tags, raw);
    if (result.reason !== null) {
      setReason(result.reason);
      return false;
    }
    if (result.tags.length === tags.length) {
      return false;
    }
    onTagsChange(result.tags);
    setInput("");
    setReason(null);
    setOpen(false);
    setActive(-1);
    return true;
  };

  const handleValueChange = (next: string) => {
    if (!next.includes(",")) {
      setInput(next);
      if (reason !== null) {
        setReason(null);
      }
      return;
    }
    /* A comma (typed or pasted) commits everything before it; the rest
       stays in the field. The first refusal stops the run there. */
    const parts = next.split(",");
    let working: string[] = [...tags];
    const rest = parts[parts.length - 1] ?? "";
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index] ?? "";
      const result = tryAddTag(working, part);
      if (result.reason !== null) {
        setReason(result.reason);
        setInput([part, ...parts.slice(index + 1)].join(","));
        onTagsChange(working);
        return;
      }
      working = result.tags;
    }
    onTagsChange(working);
    setInput(rest);
    setReason(null);
    setOpen(false);
    setActive(-1);
  };

  const removeLast = () => {
    if (tags.length === 0) {
      return;
    }
    onTagsChange(tags.slice(0, -1));
    setReason(null);
  };

  const removeTag = (tag: string) => {
    onTagsChange(tags.filter((entry) => entry !== tag));
    setReason(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <Field
      count={tags.length > 0 ? `${tags.length} / ${TAG_MAX}` : undefined}
      error={reason ?? undefined}
    >
      <FieldLabel>tags</FieldLabel>
      {tags.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="tags">
          {tags.map((tag) => (
            <li
              key={tag}
              className="inline-flex min-h-7 items-center gap-1 rounded-xs border border-rule bg-paper-sunken pr-1 pl-2 font-mono text-meta text-ink-soft pointer-coarse:min-h-11"
            >
              <span>#{tag}</span>
              <button
                type="button"
                aria-label={`remove #${tag}`}
                onClick={() => removeTag(tag)}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-xs text-ink-soft transition-colors duration-quick ease-ink hover:text-ink pointer-coarse:size-11"
              >
                <X className="size-4" strokeWidth={1.25} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative">
        <Input
          ref={inputRef}
          role="combobox"
          aria-label="tags"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listboxId : undefined}
          aria-activedescendant={listOpen && active >= 0 ? optionId(active) : undefined}
          aria-invalid={reason !== null || undefined}
          autoComplete="off"
          placeholder="add a tag"
          value={input}
          onValueChange={handleValueChange}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              const picked = listOpen && active >= 0 ? visible[active] : undefined;
              if (picked !== undefined) {
                commit(picked);
              } else {
                commit(input);
              }
            } else if (event.key === ",") {
              event.preventDefault();
              commit(input);
            } else if (event.key === "Backspace" && input === "") {
              event.preventDefault();
              removeLast();
            } else if (event.key === "ArrowDown") {
              if (listOpen) {
                event.preventDefault();
                setActive((current) => Math.min(current + 1, visible.length - 1));
              }
            } else if (event.key === "ArrowUp") {
              if (listOpen) {
                event.preventDefault();
                setActive((current) => Math.max(current - 1, -1));
              }
            } else if (event.key === "Escape" && listOpen) {
              /* code#5/flows#3: settle only the suggestion list. Stop the
                 event reaching the dialog layer, whose own Escape closes
                 the whole sheet; with the list closed, Escape falls
                 through to the dialog as usual. */
              event.preventDefault();
              event.stopPropagation();
              fetchSeqRef.current += 1;
              setOpen(false);
              setActive(-1);
            }
          }}
          onFocus={() => {
            if (visible.length > 0) {
              setOpen(true);
            }
          }}
          onBlur={() => {
            /* code#15: an in-flight fetch must not reopen the list. */
            fetchSeqRef.current += 1;
            setOpen(false);
            setActive(-1);
          }}
        />
        {listOpen ? (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="tag suggestions"
            className="absolute top-full right-0 left-0 z-10 mt-1 max-h-56 overflow-y-auto rounded-xs border border-rule bg-paper-raised p-1 shadow-float"
          >
            {visible.map((suggestion, index) => (
              <li
                key={suggestion}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                className={cx(
                  "flex min-h-9 cursor-pointer items-center rounded-xs px-2 font-mono text-ui pointer-coarse:min-h-11",
                  index === active ? "bg-ink-wash text-ink" : "text-ink-soft",
                )}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  commit(suggestion);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
              >
                #{suggestion}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Field>
  );
}
