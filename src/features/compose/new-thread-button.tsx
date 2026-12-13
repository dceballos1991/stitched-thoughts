"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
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
import type { Draft, Form, NewThreadDraft, Signature, Thread } from "@/domain/types";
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
  CLEARED_COPY,
  CLEARED_UNDO_COPY,
  composeErrorCopy,
  DailyShareSheet,
  DRAFT_DISCARD_FAILED_COPY,
  DRAFT_SAVE_DEBOUNCE_MS,
  DRAFT_SAVE_FAILED_COPY,
  consumeHandOfferPending,
  handOfferDismissed,
  handOfferDue,
  insertSeedAt,
  limitReasonFor,
  markHandOfferPending,
  NO_WORDS_COPY,
  rememberHandOfferDismissed,
  resolveSignature,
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
import { NewThreadForm, type OptionField } from "./new-thread-form";
import { tryAddTag } from "./tag-field";

type EntryVariant = "header" | "inline" | "seed" | "line" | "hero";

/**
 * What the home hero entry (wave 2b, `hero-entry.tsx`) asks the sheet
 * to open with: the words typed on the home page, optionally
 * continuing today's line (its id pins the head) or carrying today's
 * seed inserted at the end. Applied to this entry point's own state
 * in the same step that opens the sheet, so no store round-trip can
 * race the sheet's draft adoption.
 */
export type HeroOpenIntent = {
  text: string;
  dailyLineId: string | null;
  insertSeed: boolean;
  /**
   * The hero words were typed in this live session (not merely
   * restored from a resting draft): the sheet opens over them
   * without the kept-aside banner, as one continuous piece of
   * writing rather than a reopened draft.
   */
  liveSession?: boolean;
};

/**
 * The "start a thread" entry points (header, empty feed, seed strip, and
 * the feed prompt); each opens the new-thread sheet (Dialog desktop,
 * Drawer phone). The "seed" variant is the seed strip's quiet start link;
 * with `startWithSeed` opening the sheet inserts the seed word into the
 * draft (the one "use seed" behaviour, at the cursor's rest at the end).
 * Signed out, the sheet still opens; the write-first gate asks for a
 * pen name at publish and resumes the held draft after the claim.
 */
function NewThreadEntry({
  variant = "header",
  startWithSeed = false,
  continueDailyLine = false,
  heroOpenRef,
}: {
  variant?: EntryVariant;
  startWithSeed?: boolean;
  /** Hero variant only: receives the imperative opener (see below). */
  heroOpenRef?: RefObject<((intent: HeroOpenIntent) => void) | null>;
  /**
   * Open the sheet pinned to today's line (daily line round, WP2): the
   * head typesets above the textarea and the opening carries the line
   * id through draft saves and publish. A resting line draft pins any
   * entry point the same way, once its id revalidates against today.
   */
  continueDailyLine?: boolean;
}): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const router = useRouter();
  const me = useStitched((state) => state.me);
  const seed = useStitched((state) => state.seed);
  const todayLine = useStitched((state) => state.dailyLine ?? null);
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
  /* The line id a resting draft was started from (WP0/WP2); revalidated
     against today's line below, so a stale id pins nothing. */
  const [draftLineId, setDraftLineId] = useState<string | null>(initialDraft?.dailyLineId ?? null);
  /* The share-first published sheet for a line thread just opened (WP2):
     its data rests while closed so the sheet can settle shut, and the
     finish it owes (toast, navigation, hand offer) waits in the ref. */
  const [publishedSheet, setPublishedSheet] = useState<{
    open: boolean;
    thread: Thread;
    headText: string;
  } | null>(null);
  const pendingFinishRef = useRef<{
    thread: Thread;
    willOfferHand: boolean;
    wordsLeftBefore: number;
    publishedCount: number;
  } | null>(null);
  const [tagReason, setTagReason] = useState<string | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  /* The open option field, lifted so a refused publish can open the
     tags field (ui1 chips row). */
  const [openField, setOpenField] = useState<OptionField | null>(null);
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
  const handOfferDisarmRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => handOfferDisarmRef.current?.();
  }, []);
  /* Seed-door space guard (ux-explore F-17): the seed pre-fills as the
     opening's first word; the first typed character must not fuse into
     it ("glovethe") — a space is inserted before that character. */
  const seedGuardRef = useRef<{ prefix: string; seedEnd: number } | null>(null);
  const titleInputId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-title`;
  const textareaId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-opening`;

  const signature: Signature = resolveSignature(signatureChoice, me);
  const lang: string = langOverride ?? detectLanguage(text);
  /* The pinned head, when this opening continues today's line: entered
     from the line button, or restored from a resting line draft whose
     id still matches today. A stale or absent id pins nothing, and the
     opening publishes as an ordinary headless thread. */
  const pinnedLine =
    (continueDailyLine ? todayLine : null) ??
    (draftLineId !== null && todayLine !== null && todayLine.id === draftLineId ? todayLine : null);
  const pinnedLineId = pinnedLine?.id ?? null;
  const count = countWords(text);
  /* Write-first (D-17): signed out there is no spool yet, so the
     trial opening is bounded by the stitch cap only; the real spool
     is checked after claim, server-side. */
  const left = me === null ? LIMITS.word.spool : wordsLeftToday(me);
  const limit = Math.min(STITCH_MAX_WORDS, left);
  const limitReason = limitReasonFor(count, limit, null, left);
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
    let value = next;
    const guard = seedGuardRef.current;
    if (guard !== null) {
      if (value.startsWith(guard.prefix) && value.length > guard.seedEnd && !/\s/u.test(value[guard.seedEnd] ?? "")) {
        value = `${value.slice(0, guard.seedEnd)} ${value.slice(guard.seedEnd)}`;
        seedGuardRef.current = null;
      } else if (!value.startsWith(guard.prefix) || value.length < guard.seedEnd) {
        seedGuardRef.current = null;
      }
    }
    setText(value);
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
      setDraftLineId(live.dailyLineId ?? null);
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
        /* code#2 + ux-explore F-03: pending tag text rests as typed while
           the tags field is open — a 400ms pause mid-word must never
           commit a partial chip or clear the field. The commit (with the
           field's own validation) happens on Enter/comma/suggestion, or
           once the field closes and the save runs again. A refusal also
           keeps the text as typed in `tagInput` on the draft. */
        let saveTags = tags;
        let saveTagInput = "";
        if (tagInput.trim() !== "") {
          if (openField === "tags") {
            saveTagInput = tagInput;
          } else {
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
            dailyLineId: pinnedLineId,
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
  }, [client, form, langOverride, openField, pinnedLineId, signatureChoice, tags, tagInput, text, title, toast]);

  /* Clear (wave 2, W6): empties the sheet in one tap beside the input,
     never asking for confirmation. With anything written, an undo toast
     restores the whole sheet (the pending discard lands first, so the
     restored draft saves after it). Empty clears silently. */
  const clearComposer = () => {
    const prev = {
      form,
      title,
      text,
      signatureChoice,
      tags: [...tags],
      langOverride,
      tagInput,
      draftLineId,
      tagReason,
      openField,
      restored,
      adoptedAt: adoptedRef.current,
    };
    const hadContent =
      prev.text.trim() !== "" ||
      prev.title.trim() !== "" ||
      prev.tags.length > 0 ||
      prev.tagInput.trim() !== "";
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
    setDraftLineId(null);
    seedGuardRef.current = null;
    setTagReason(null);
    discardPendingRef.current = (async () => {
      try {
        await client.discardDraft?.({ kind: "new-thread" });
      } catch {
        toast(DRAFT_DISCARD_FAILED_COPY);
      }
    })();
    if (hadContent) {
      toast(CLEARED_COPY, {
        action: {
          label: CLEARED_UNDO_COPY,
          onAction: () => {
            suppressSaveRef.current = false;
            typedRef.current = true;
            adoptedRef.current = prev.adoptedAt;
            setRestored(prev.restored);
            setForm(prev.form);
            setTitle(prev.title);
            setText(prev.text);
            setSignatureChoice(prev.signatureChoice);
            setTags(prev.tags);
            setLangOverride(prev.langOverride);
            setTagInput(prev.tagInput);
            setDraftLineId(prev.draftLineId);
            setTagReason(prev.tagReason);
            setOpenField(prev.openField);
          },
        },
      });
    }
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
        setDraftLineId(resting.dailyLineId ?? null);
        setTagReason(null);
        setRestored(true);
      }
      if (startWithSeed && seed !== "") {
        const baseText = resting?.text ?? text;
        const inserted = insertSeedAt(baseText, seed, baseText.length);
        seedGuardRef.current = {
          prefix: inserted.text.slice(0, inserted.cursor),
          seedEnd: inserted.cursor,
        };
        setText(inserted.text);
        typedRef.current = true;
        suppressSaveRef.current = false;
      }
      setSheetOpen(true);
    }
  }

  /* The hero entry's opener (wave 2b): adopt the resting draft's
     fields exactly as `openSheet` does, then let the hero's own words
     win over the resting text. A line chip pins today's line for
     this opening; plain hero words that differ from the resting
     draft open headless (they are a new opening, not a continuation
     of the resting line draft), while hero words equal to the
     resting text keep its pin. The seed chip inserts today's seed
     at the end, the seed door's one behaviour. Typed state is
     marked so the autosave rests the hero words even if the sheet
     closes untouched. */
  function openHeroSheet(intent: HeroOpenIntent): void {
    if (spoolEmpty) {
      toast(NO_WORDS_COPY);
      return;
    }
    const resting = drafts.find(
      (draft): draft is NewThreadDraft => draft.kind === "new-thread",
    );
    let baseText = text;
    let lineId: string | null = null;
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
      setDraftLineId(resting.dailyLineId ?? null);
      setTagReason(null);
      setRestored(true);
      baseText = resting.text;
      lineId = resting.dailyLineId ?? null;
    }
    if (intent.text.trim() !== "") {
      if (intent.liveSession === true || intent.text !== baseText) {
        lineId = null;
        /* Fresh hero words are live words, not a restored draft: no
           kept-aside banner over them. (The hero autosave may already
           have rested the same words; that does not make this
           opening a restore.) */
        setRestored(false);
        adoptedRef.current = null;
      }
      baseText = intent.text;
    }
    if (intent.dailyLineId !== null) {
      lineId = intent.dailyLineId;
    }
    setDraftLineId(lineId);
    let seedGuard: typeof seedGuardRef.current = null;
    if (intent.insertSeed && seed !== "") {
      const inserted = insertSeedAt(baseText, seed, baseText.length);
      seedGuard = {
        prefix: inserted.text.slice(0, inserted.cursor),
        seedEnd: inserted.cursor,
      };
      baseText = inserted.text;
    }
    if (baseText !== text) {
      changeText(baseText);
    }
    /* Arm the seed-door space guard after the text lands, so the
       writer's first typed character cannot fuse into the seed. */
    seedGuardRef.current = seedGuard;
    setSheetOpen(true);
  }

  /* The hero opener is re-registered every render so it always closes
     over the freshest draft and line state. */
  useEffect(() => {
    if (heroOpenRef !== undefined) {
      heroOpenRef.current = openHeroSheet;
    }
  });

  /* What a landed publish still owes once any published sheet settles:
     the hand-mark offer (marked pending for the new thread, with this
     entry point's timer as the no-composer fallback), the quiet toast,
     the navigation, and focus on the first knot. Shared by the ordinary
     path and the share-first line path (daily line round, WP2). */
  function finishPublished({
    thread,
    willOfferHand,
    wordsLeftBefore,
    publishedCount,
  }: {
    thread: Thread;
    willOfferHand: boolean;
    wordsLeftBefore: number;
    publishedCount: number;
  }) {
    if (willOfferHand) {
      /* The offer waits for the writer's next interaction on the new
         thread (ux-thread F16), not a timer over the landing: mark it
         pending for that thread's composer, with this entry point's own
         interaction arm as the no-composer fallback — whoever fires
         first consumes the pending mark, so it opens exactly once. */
      markHandOfferPending(thread.id);
      handOfferDisarmRef.current?.();
      const fire = () => {
        disarm();
        if (consumeHandOfferPending(thread.id)) {
          setHandOfferOpen(true);
        }
      };
      const disarm = () => {
        window.removeEventListener("pointerdown", fire, true);
        window.removeEventListener("keydown", onKey, true);
        if (handOfferDisarmRef.current === disarm) {
          handOfferDisarmRef.current = null;
        }
      };
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta") {
          return;
        }
        fire();
      };
      handOfferDisarmRef.current = disarm;
      window.addEventListener("pointerdown", fire, true);
      window.addEventListener("keydown", onKey, true);
    }
    toast(
      `thread opened. others can stitch to it now. ${wordsLabel(wordsLeftBefore - publishedCount)} left today.`,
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
  }

  /* Closing the share-first sheet lands the writer in their thread:
     the owed finish runs once, however the sheet was dismissed. */
  function closePublishedSheet(open: boolean) {
    if (open) {
      return;
    }
    setPublishedSheet((current) => (current === null ? null : { ...current, open: false }));
    const pending = pendingFinishRef.current;
    pendingFinishRef.current = null;
    if (pending !== null) {
      finishPublished(pending);
    }
  }

  /* The held draft carries every field as composed; publishing reads
     only from it (plan 15 contract). The pending tag text rides in
     the draft and commits inside publishHeld, before anything is
     sent — the capture guard below keeps an invalid pending tag from
     ever reaching the gate. The pinned line id rides along the same
     way (daily line round, WP2), so a trial opening held for sign-in
     still opens on today's line when it resumes after the claim. */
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
        dailyLineId: pinnedLineId,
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
      setOpenField("tags");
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
        held.draft.signature ?? resolveSignature(null, currentMe);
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
      /* The line this opening continues: the held draft's pinned id,
         revalidated against today's line, else the live pin. A stale
         or foreign id opens headless and never blocks publishing. */
      const heldLineId = held.draft.dailyLineId ?? null;
      const publishLineId =
        heldLineId !== null && todayLine !== null && todayLine.id === heldLineId
          ? heldLineId
          : pinnedLineId;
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
        /* Today's line, when this opening continues it (WP2): the client
           revalidates the id against the opener's shard and opens an
           ordinary thread instead when it no longer matches. */
        ...(publishLineId !== null ? { dailyLineId: publishLineId } : {}),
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
      setDraftLineId(null);
      setTagReason(null);
      setOpenField(null);
      /* Share first (daily line round, WP2): a thread opened on today's
         line offers its plain-text share slip in a quiet sheet before
         the writer lands in the thread. The owed finish — hand offer,
         toast, navigation — waits until that sheet closes, so the copy
         button is reachable before any reveal wall exists and exactly
         one sheet ever covers the thread. An ordinary thread, or a
         line id the client no longer accepts, finishes at once. */
      /* The head the sheet quotes is the one the seam served with the
         thread (derived from its line id); the pinned/today words are
         the fallback for a client that serves ids without heads. */
      const publishedHead =
        thread.dailyLineHead !== null && thread.dailyLineHead.trim() !== ""
          ? thread.dailyLineHead
          : thread.dailyLineId !== null && pinnedLine !== null && thread.dailyLineId === pinnedLine.id
            ? pinnedLine.text
            : thread.dailyLineId !== null && todayLine?.id === thread.dailyLineId
              ? todayLine.text
              : "";
      if (thread.dailyLineId !== null && publishedHead.trim() !== "") {
        pendingFinishRef.current = {
          thread,
          willOfferHand,
          wordsLeftBefore,
          publishedCount: count,
        };
        setPublishedSheet({ open: true, thread, headText: publishedHead });
      } else {
        finishPublished({ thread, willOfferHand, wordsLeftBefore, publishedCount: count });
      }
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
      openField={openField}
      onOpenFieldChange={setOpenField}
      lang={lang}
      onLangChange={changeLangOverride}
      titleInputId={titleInputId}
      textareaId={textareaId}
      signatureCarriedOver={signatureChoice === null && me?.lastSignature != null}
      onClearDraft={clearComposer}
      dailyLine={pinnedLine}
    />
  );

  return (
    <>
      {variant === "hero" ? null : variant === "line" ? (
        <Button
          type="button"
          variant="quiet"
          size="sm"
          aria-haspopup="dialog"
          onClick={openSheet}
          className="text-ui text-ink-soft underline-offset-4 decoration-rule-strong hover:text-ink hover:underline"
        >
          continue it.
        </Button>
      ) : variant === "seed" ? (
        spoolEmpty ? (
          <p className="font-mono text-meta text-ink-soft">no words left today.</p>
        ) : (
          <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={openSheet}>
            {seed !== "" ? `start a thread on ${seed}` : "start a thread on today's seed"}
          </Button>
        )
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
      <DailyShareSheet
        thread={publishedSheet?.thread ?? null}
        headText={publishedSheet?.headText ?? ""}
        seedWord={seed}
        open={publishedSheet?.open ?? false}
        onOpenChange={closePublishedSheet}
      />
      <ResponsiveDialog
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          /* Closing settles the open option field so the next opening
             starts with every field tucked behind its chip. */
          if (!open) setOpenField(null);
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
                setOpenField("tags");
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

/**
 * The today-block's way into the line composer (daily line round, WP2;
 * Opus taste round): one secondary "continue it." that opens the
 * new-thread sheet pinned to today's line. With no line for this
 * reader it renders nothing — the block hides with it, and no dead
 * door stands in its place.
 */
export function DailyLineButton(): React.ReactNode {
  const dailyLine = useStitched((state) => state.dailyLine ?? null);
  if (dailyLine === null || dailyLine.text.trim() === "") {
    return null;
  }
  return <NewThreadEntry variant="line" continueDailyLine />;
}

/**
 * The home hero entry's sheet (wave 2b): renders no trigger of its
 * own; the hero calls `heroOpenRef.current(intent)` to open the
 * ordinary new-thread sheet prefilled (see `openHeroSheet`).
 */
export function NewThreadHeroOpener({
  heroOpenRef,
}: {
  heroOpenRef: RefObject<((intent: HeroOpenIntent) => void) | null>;
}): React.ReactNode {
  return <NewThreadEntry variant="hero" heroOpenRef={heroOpenRef} />;
}
