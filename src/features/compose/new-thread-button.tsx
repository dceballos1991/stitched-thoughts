"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import {
  countWords,
  detectLanguage,
  LIMITS,
  keptDays,
  normalizeTag,
  primaryLanguageSubtag,
  STITCH_MAX_WORDS,
  TAG_MAX,
  TITLE_MAX_WORDS,
  wordsLeftToday,
} from "@/domain/rules";
import type { Draft, Form, NewThreadDraft, Signature } from "@/domain/types";
import { HandMarkDialog } from "@/features/hand";
import { WriteFirstGate, type HeldPublish } from "@/features/gates/write-first";
import {
  Button,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  useSoundOptional,
  useToast,
} from "@/ui";
import {
  composeErrorCopy,
  DRAFT_DISCARD_FAILED_COPY,
  DRAFT_SAVE_DEBOUNCE_MS,
  DRAFT_SAVE_FAILED_COPY,
  consumeHandOfferPending,
  handOfferDismissed,
  handOfferDue,
  insertSeedAt,
  markHandOfferPending,
  NO_WORDS_COPY,
  rememberHandOfferDismissed,
  stitchLimitReason,
  textUsesSeed,
  wordsLabel,
} from "./controls";

const EMPTY_DRAFTS: Draft[] = [];

/** Tags kept aside in a resting draft, re-normalised on the way back in (round 3 WP1). */
function restoredTags(draft: NewThreadDraft | undefined): string[] {
  const out: string[] = [];
  for (const raw of draft?.tags ?? []) {
    const tag = normalizeTag(raw);
    if (tag !== null && !out.includes(tag) && out.length < TAG_MAX) {
      out.push(tag);
    }
  }
  return out;
}

/** The language override kept aside in a resting draft, or null for auto-detection. */
function restoredLang(draft: NewThreadDraft | undefined): string | null {
  const primary = primaryLanguageSubtag(draft?.lang ?? "");
  return primary === "" || primary === "und" ? null : primary;
}

/** Uncommitted tag text kept aside in a resting draft (code#2), as typed. */
function restoredTagInput(draft: NewThreadDraft | undefined): string {
  return draft?.tagInput ?? "";
}
import { usePublishSequelSounds } from "./sound-hooks";
import { NewThreadForm } from "./new-thread-form";
import { tryAddTag } from "./tag-field";

type EntryVariant = "header" | "inline" | "seed" | "prompt";

/*
 * The quiet serif prompt line at the top of the feed's Open tab, set like
 * the composer placeholder on a hairline. Opens the new-thread sheet; at
 * zero words left it is a still line naming the spool instead.
 */
const PROMPT_LINE =
  "min-h-11 w-full items-center pb-2 font-serif text-piece italic text-ink-faint";

/**
 * The "start a thread" entry points (header, empty feed, seed strip, and
 * the feed prompt); each opens the new-thread sheet (Dialog desktop,
 * Drawer phone). The "seed" variant is the seed strip's quiet start link;
 * with `startWithSeed` opening the sheet inserts the seed word into the
 * draft (the one "use seed" behaviour, at the cursor's rest at the end).
 * Signed out, every entry point opens the sign-in dialog instead.
 */
function NewThreadEntry({
  variant = "header",
  startWithSeed = false,
}: {
  variant?: EntryVariant;
  startWithSeed?: boolean;
}): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const router = useRouter();
  const me = useStitched((state) => state.me);
  const seed = useStitched((state) => state.seed);
  const now = useStitched((state) => state.now);
  const drafts = useStitched((state) => state.drafts ?? EMPTY_DRAFTS);
  const sound = useSoundOptional();
  const publishSequel = usePublishSequelSounds();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [handOfferOpen, setHandOfferOpen] = useState(false);
  /* The one new-thread draft rests here between visits (idea 2): closing
     the sheet says nothing; reopening finds the words kept aside. */
  const initialDraft = drafts.find(
    (draft): draft is NewThreadDraft => draft.kind === "new-thread",
  );
  const [form, setForm] = useState<Form>(initialDraft?.form ?? "fragment");
  const [title, setTitle] = useState(initialDraft?.title ?? "");
  const [text, setText] = useState(initialDraft?.text ?? "");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(initialDraft?.signature ?? null);
  const [tags, setTags] = useState<string[]>(() => restoredTags(initialDraft));
  /* The writer's language pick; null means detection from the words,
     which updates as the opening is typed until a pick overrides it. */
  const [langOverride, setLangOverride] = useState<string | null>(() => restoredLang(initialDraft));
  /* Pending tag text + its refusal reason live here (code#2) so publish
     and draft saves commit them with validation instead of dropping them. */
  const [tagInput, setTagInput] = useState(() => restoredTagInput(initialDraft));
  const [tagReason, setTagReason] = useState<string | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  /* Expanded summary controls, lifted so a refused publish can open them. */
  const [expanded, setExpanded] = useState(false);
  const [restored, setRestored] = useState(initialDraft !== undefined);
  const [publishing, setPublishing] = useState(false);
  const suppressSaveRef = useRef(false);
  /* Draft adoption bookkeeping (code#11/#10), mirroring the stitch
     composer: untouched state never autosaves, a pending discard lands
     before the next save, and a save failure toasts once. */
  const typedRef = useRef(false);
  const adoptedRef = useRef<string | null>(initialDraft?.updatedAt ?? null);
  const discardPendingRef = useRef<Promise<void> | null>(null);
  const saveFailureNoticedRef = useRef(false);
  /* One clientMutationId per publish attempt sequence (plan 15
     contract): minted once per sequence, reused on retry/resume,
     re-minted on success. State, so the gate's held prop never
     reads a ref during render. */
  const [mutationId, setMutationId] = useState<string>(() =>
    globalThis.crypto?.randomUUID?.() ?? `mutation-${Date.now()}`,
  );
  const handOfferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (handOfferTimerRef.current !== null) {
        clearTimeout(handOfferTimerRef.current);
      }
    };
  }, []);
  const titleInputId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-title`;
  const textareaId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-opening`;

  const signature: Signature = signatureChoice ?? me?.lastSignature ?? "anonymous";
  const lang: string = langOverride ?? detectLanguage(text);
  const count = countWords(text);
  /* Write-first (D-17): signed out there is no spool yet, so the
     trial opening is bounded by the stitch cap only; the real spool
     is checked after claim, server-side. */
  const left = me === null ? LIMITS.word.spool : wordsLeftToday(me);
  const limit = Math.min(STITCH_MAX_WORDS, left);
  const limitReason = stitchLimitReason(limit, null, left);
  const titleCount = countWords(title);
  const titleOver = titleCount > TITLE_MAX_WORDS;
  const titlePunctuationOnly = title.trim() !== "" && titleCount === 0;
  const canPublish = count > 0 && count <= limit && !titleOver && !titlePunctuationOnly && !publishing;
  const spoolEmpty = me !== null && left === 0;

  const changeForm = (next: Form) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setForm(next);
  };
  const changeTitle = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setTitle(next);
  };
  const changeText = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setText(next);
  };
  const changeSignatureChoice = (next: Signature) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setSignatureChoice(next);
  };
  const changeTags = (next: string[]) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setTags(next);
  };
  const changeLangOverride = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setLangOverride(primaryLanguageSubtag(next) || null);
  };
  const changeTagInput = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setTagInput(next);
  };
  const changeTagReason = (next: string | null) => {
    setTagReason(next);
  };

  /* Adopt a resting draft that arrives after mount while this entry
     point has not been typed in (code#11), so the empty initial state
     can never autosave over it. Opening the sheet adopts again below. */
  useEffect(() => {
    if (typedRef.current) {
      return;
    }
    const live = drafts.find(
      (draft): draft is NewThreadDraft => draft.kind === "new-thread",
    );
    if (live !== undefined && live.updatedAt !== adoptedRef.current) {
      adoptedRef.current = live.updatedAt;
      setForm(live.form);
      setTitle(live.title);
      setText(live.text);
      setSignatureChoice(live.signature);
      setTags(restoredTags(live));
      setLangOverride(restoredLang(live));
      setTagInput(restoredTagInput(live));
      setRestored(true);
    }
  }, [drafts]);

  /* Autosave (idea 2): edits rest on this device a breath after they
     settle. Untouched state never autosaves (code#11), and a pending
     discard lands before the next save (code#10). */
  useEffect(() => {
    if (suppressSaveRef.current || !typedRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      void (async () => {
        const pendingDiscard = discardPendingRef.current;
        if (pendingDiscard !== null) {
          await pendingDiscard;
        }
        if (suppressSaveRef.current) {
          return;
        }
        /* code#2: pending tag text commits when the draft saves, with the
           field's own validation. A refusal keeps the text as typed in
           `tagInput` on the draft — never silently dropped. */
        let saveTags = tags;
        let saveTagInput = "";
        if (tagInput.trim() !== "") {
          const pending = tryAddTag(tags, tagInput);
          if (pending.reason === null && pending.tags.length !== tags.length) {
            saveTags = pending.tags;
            setTags(pending.tags);
            setTagInput("");
            setTagReason(null);
          } else if (pending.reason !== null) {
            saveTagInput = tagInput;
          }
        }
        try {
          await client.saveDraft?.({
            kind: "new-thread",
            form,
            title,
            text,
            signature: signatureChoice,
            tags: [...saveTags],
            lang: langOverride,
            tagInput: saveTagInput === "" ? undefined : saveTagInput,
            updatedAt: new Date().toISOString(),
          });
          saveFailureNoticedRef.current = false;
        } catch {
          if (!saveFailureNoticedRef.current) {
            saveFailureNoticedRef.current = true;
            toast(DRAFT_SAVE_FAILED_COPY);
          }
        }
      })();
    }, DRAFT_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [client, form, langOverride, signatureChoice, tags, tagInput, text, title, toast]);

  const discardRestored = () => {
    suppressSaveRef.current = true;
    typedRef.current = true;
    adoptedRef.current = null;
    setRestored(false);
    setForm("fragment");
    setTitle("");
    setText("");
    setSignatureChoice(null);
    setTags([]);
    setLangOverride(null);
    setTagInput("");
    setTagReason(null);
    discardPendingRef.current = (async () => {
      try {
        await client.discardDraft?.({ kind: "new-thread" });
      } catch {
        toast(DRAFT_DISCARD_FAILED_COPY);
      }
    })();
  };

  function openSheet() {
    if (spoolEmpty) {
      /* At 0 words left the entry point explains instead of opening a dead form (code#21). */
      toast(NO_WORDS_COPY);
    } else {
      /* Opening adopts whatever draft rests in the store — written in an
         earlier visit, or kept aside by another entry point this session —
         so the words and the kept-aside row arrive together. */
      const resting = drafts.find(
        (draft): draft is NewThreadDraft => draft.kind === "new-thread",
      );
      if (resting !== undefined) {
        typedRef.current = false;
        adoptedRef.current = resting.updatedAt;
        setForm(resting.form);
        setTitle(resting.title);
        setText(resting.text);
        setSignatureChoice(resting.signature);
        setTags(restoredTags(resting));
        setLangOverride(restoredLang(resting));
        setTagInput(restoredTagInput(resting));
        setTagReason(null);
        setRestored(true);
      }
      if (startWithSeed && seed !== "") {
        const baseText = resting?.text ?? text;
        changeText(insertSeedAt(baseText, seed, baseText.length).text);
      }
      setSheetOpen(true);
    }
  }

  /* The held draft carries every field as composed; publishing reads
     only from it (plan 15 contract). The pending tag text rides in
     the draft and commits inside publishHeld, before anything is
     sent — the capture guard below keeps an invalid pending tag from
     ever reaching the gate. */
  function heldDraft(): HeldPublish {
    return {
      draft: {
        kind: "new-thread",
        form,
        title,
        text,
        signature,
        tags: [...tags],
        lang: langOverride,
        tagInput: tagInput === "" ? undefined : tagInput,
        updatedAt: new Date().toISOString(),
      },
      clientMutationId: mutationId,
    };
  }

  async function publishHeld(held: HeldPublish) {
    if (held.draft.kind !== "new-thread" || !canPublish) {
      return;
    }
    const currentMe = client.getSnapshot().me;
    if (currentMe === null || !currentMe.claimed) {
      return;
    }
    /* code#2: commit pending tag text before anything is sent. A refusal
       (invalid, duplicate, fourth) keeps the sheet open: the reason shows
       under the field and focus lands in it. */
    const pending = tryAddTag(held.draft.tags ?? [], held.draft.tagInput ?? "");
    if (pending.reason !== null) {
      setExpanded(true);
      setTagReason(pending.reason);
      requestAnimationFrame(() => tagInputRef.current?.focus());
      return;
    }
    const publishTags = pending.tags;
    if (publishTags.length !== tags.length) {
      setTags(publishTags);
      setTagInput("");
    }
    setTagReason(null);
    setPublishing(true);
    try {
      const keptTodayBefore = keptDays(currentMe.keptDates, now).keptToday;
      const wordsLeftBefore = wordsLeftToday(currentMe);
      /* The hand-mark offer counts an opening as a stitch (code#2): due
         when this named opening is the first named stitch anywhere. */
      const namedMineBefore = await client
        .getMyStats()
        .then((stats) => stats.namedStitches)
        .catch(() => 0);
      const heldSignature: Signature =
        held.draft.signature ?? currentMe.lastSignature ?? "anonymous";
      const willOfferHand = handOfferDue({
        signature: heldSignature,
        namedMineBefore,
        hasHandMark: Boolean(currentMe.handMark),
        dismissed: handOfferDismissed(),
      });
      const trimmedTitle = held.draft.title.trim();
      const publishPrimary = primaryLanguageSubtag(
        held.draft.lang ?? detectLanguage(held.draft.text),
      );
      const thread = await client.openThread({
        form: held.draft.form,
        title: trimmedTitle === "" ? null : trimmedTitle,
        text: held.draft.text.trim(),
        signature: heldSignature,
        /* A thread is tagged with the seed only when the word itself
           stands in the opening — never wordlessly (council-final #8). */
        useSeed: textUsesSeed(held.draft.text, seed),
        tags: [...publishTags],
        /* The detected language, or the writer's pick; undetected is
           left to the client, which detects from the opening itself. */
        lang: publishPrimary === "" || publishPrimary === "und" ? undefined : publishPrimary,
        clientMutationId: held.clientMutationId,
      });
      setMutationId(globalThis.crypto?.randomUUID?.() ?? `mutation-${Date.now()}`);
      sound?.play("thread.open");
      publishSequel({
        seal: !keptTodayBefore,
        spoolEmpty: wordsLeftBefore - count === 0,
      });
      /* Opened words no longer rest: the draft is spent, quietly. The
         sheet resets to its defaults for the next opening (code#13):
         fragment, no title, no words — while signing falls back to the
         last choice, carried over as "as last time". */
      suppressSaveRef.current = true;
      adoptedRef.current = null;
      setRestored(false);
      discardPendingRef.current = (async () => {
        try {
          await client.discardDraft?.({ kind: "new-thread" });
        } catch {
          toast(DRAFT_DISCARD_FAILED_COPY);
        }
      })();
      setSheetOpen(false);
      setForm("fragment");
      setSignatureChoice(null);
      setText("");
      setTitle("");
      setTags([]);
      setLangOverride(null);
      setTagInput("");
      setTagReason(null);
      setExpanded(false);
      /* The offer is a sheet of its own after the publish settles
         (code#2). This entry point may unmount on the navigation below,
         so the offer is marked pending for the new thread and that
         thread's composer — which mounts on arrival — is the opener.
         This timer is only the fallback for a surface with no composer
         to pick it up: it stands down once the pending mark is consumed,
         so exactly one sheet ever opens. */
      if (willOfferHand) {
        markHandOfferPending(thread.id);
        handOfferTimerRef.current = setTimeout(() => {
          if (consumeHandOfferPending(thread.id)) {
            setHandOfferOpen(true);
          }
        }, 1500);
      }
      toast(
        `thread opened. others can stitch to it now. ${wordsLabel(wordsLeftBefore - count)} left today.`,
      );
      router.push(`/t/${thread.id}`);
      /* Land focus on the opened thread's first knot once it mounts,
         instead of dropping it on <body> after navigation. Scoped to
         the current page's <main> and this thread's path, so a late
         timer can never focus a knot belonging to another screen. */
      const threadPath = `/t/${thread.id}`;
      setTimeout(() => {
        if (!window.location.pathname.startsWith(threadPath)) {
          return;
        }
        document.querySelector<HTMLElement>("main [data-knot]")?.focus();
      }, 400);
    } catch (error) {
      /* The toast explains the failure on screen, so no error sound. */
      toast(composeErrorCopy(error));
    } finally {
      setPublishing(false);
    }
  }

  const fields = (
    <NewThreadForm
      form={form}
      onFormChange={changeForm}
      title={title}
      onTitleChange={changeTitle}
      titleCount={titleCount}
      text={text}
      onTextChange={changeText}
      seed={seed}
      count={count}
      limit={limit}
      limitReason={limitReason}
      wordsLeft={left}
      signature={signature}
      onSignatureChange={changeSignatureChoice}
      penName={me?.penName ?? ""}
      tags={tags}
      onTagsChange={changeTags}
      tagInput={tagInput}
      onTagInputChange={changeTagInput}
      tagReason={tagReason}
      onTagReasonChange={changeTagReason}
      tagInputRef={tagInputRef}
      expanded={expanded}
      onExpandedChange={setExpanded}
      lang={lang}
      onLangChange={changeLangOverride}
      titleInputId={titleInputId}
      textareaId={textareaId}
      signatureCarriedOver={signatureChoice === null && me?.lastSignature != null}
      restored={restored}
      onDiscardDraft={discardRestored}
    />
  );

  return (
    <>
      {variant === "prompt" ? (
        spoolEmpty ? (
          <div className="border-b border-rule">
            <p className={`flex ${PROMPT_LINE}`}>no words left today</p>
          </div>
        ) : (
          <div className="border-b border-rule">
            <Button
              type="button"
              variant="quiet"
              aria-haspopup="dialog"
              onClick={openSheet}
              className={`${PROMPT_LINE} h-auto justify-start px-0 text-left hover:text-ink-soft hover:no-underline`}
            >
              start a thread...
            </Button>
          </div>
        )
      ) : variant === "seed" ? (
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={openSheet}>
          {seed !== "" ? `start a thread on ${seed}` : "start a thread on today's seed"}
        </Button>
      ) : variant === "inline" ? (
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={openSheet}>
          start a thread
        </Button>
      ) : (
        <Button type="button" variant="primary" size="sm" aria-haspopup="dialog" onClick={openSheet}>
          start a thread
        </Button>
      )}
      <HandMarkDialog
        offer
        open={handOfferOpen}
        onOpenChange={setHandOfferOpen}
        onDismiss={rememberHandOfferDismissed}
      />
      <ResponsiveDialog
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          /* Closing settles the expanded controls (they were form-local
             until code#2 lifted them) so the next opening starts collapsed. */
          if (!open) setExpanded(false);
        }}
      >
        <ResponsiveDialogContent initialFocus={`#${textareaId}`}>
          <ResponsiveDialogTitle>start a thread</ResponsiveDialogTitle>
          <div
            onClickCapture={(event) => {
              /* Pending-tag refusal lands before the gate ever sees
                 the publish tap (code#2) — only that tap is guarded,
                 so cancel/close always work with a refusal resting. */
              const target = event.target as HTMLElement | null;
              const button = target?.closest?.("button");
              if (button === null || button === undefined || button.textContent?.trim() !== "open thread") {
                return;
              }
              const pending = tryAddTag(tags, tagInput);
              if (pending.reason !== null) {
                event.preventDefault();
                event.stopPropagation();
                setExpanded(true);
                setTagReason(pending.reason);
                requestAnimationFrame(() => tagInputRef.current?.focus());
              }
            }}
          >
            {fields}
            <div className="flex items-center justify-end gap-3">
              <ResponsiveDialogClose variant="quiet">cancel</ResponsiveDialogClose>
              <WriteFirstGate
                held={heldDraft()}
                onPublishReady={(held) => void publishHeld(held)}
              >
                <Button type="button" variant="primary" disabled={!canPublish}>
                  open thread
                </Button>
              </WriteFirstGate>
            </div>
          </div>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}

/** The header/empty-feed/seed-strip entry points into the new-thread sheet. */
export function NewThreadButton({
  variant = "header",
  startWithSeed = false,
}: {
  variant?: "header" | "inline" | "seed";
  startWithSeed?: boolean;
}): React.ReactNode {
  return <NewThreadEntry variant={variant} startWithSeed={startWithSeed} />;
}

/** The feed's quiet "start a thread..." prompt line (see PROMPT_LINE). */
export function NewThreadPrompt(): React.ReactNode {
  return <NewThreadEntry variant="prompt" />;
}
