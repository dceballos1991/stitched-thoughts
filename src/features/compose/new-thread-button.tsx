"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import { countWords, keptDays, STITCH_MAX_WORDS, TITLE_MAX_WORDS, wordsLeftToday } from "@/domain/rules";
import type { Form, Signature } from "@/domain/types";
import { SignInDialog } from "@/features/me";
import {
  Button,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  useSoundOptional,
  useToast,
} from "@/ui";
import { composeErrorCopy, insertSeedAt, NO_WORDS_COPY, stitchLimitReason, textUsesSeed, wordsLabel } from "./controls";
import { usePublishSequelSounds } from "./sound-hooks";
import { NewThreadForm } from "./new-thread-form";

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
  const sound = useSoundOptional();
  const publishSequel = usePublishSequelSounds();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [form, setForm] = useState<Form>("fragment");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(null);
  const [publishing, setPublishing] = useState(false);
  const titleInputId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-title`;

  const signature: Signature = signatureChoice ?? me?.lastSignature ?? "anonymous";
  const count = countWords(text);
  const left = wordsLeftToday(me);
  const limit = Math.min(STITCH_MAX_WORDS, left);
  const limitReason = stitchLimitReason(limit, null, left);
  const titleCount = countWords(title);
  const titleOver = titleCount > TITLE_MAX_WORDS;
  const titlePunctuationOnly = title.trim() !== "" && titleCount === 0;
  const canPublish = count > 0 && count <= limit && !titleOver && !titlePunctuationOnly && !publishing;
  const spoolEmpty = me !== null && left === 0;

  function openSheet() {
    if (me === null) {
      setSignInOpen(true);
    } else if (spoolEmpty) {
      /* At 0 words left the entry point explains instead of opening a dead form (code#21). */
      toast(NO_WORDS_COPY);
    } else {
      if (startWithSeed && seed !== "") {
        setText((draft) => insertSeedAt(draft, seed, draft.length).text);
      }
      setSheetOpen(true);
    }
  }

  async function publish() {
    if (!canPublish || me === null) {
      return;
    }
    setPublishing(true);
    const keptTodayBefore = keptDays(me.keptDates, now).keptToday;
    const wordsLeftBefore = wordsLeftToday(me);
    try {
      const trimmedTitle = title.trim();
      const thread = await client.openThread({
        form,
        title: trimmedTitle === "" ? null : trimmedTitle,
        text: text.trim(),
        signature,
        /* A thread is tagged with the seed only when the word itself
           stands in the opening — never wordlessly (council-final #8). */
        useSeed: textUsesSeed(text, seed),
      });
      sound?.play("thread.open");
      publishSequel({
        seal: !keptTodayBefore,
        spoolEmpty: wordsLeftBefore - count === 0,
      });
      setSheetOpen(false);
      setText("");
      setTitle("");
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
      onFormChange={setForm}
      title={title}
      onTitleChange={setTitle}
      titleCount={titleCount}
      text={text}
      onTextChange={setText}
      seed={seed}
      count={count}
      limit={limit}
      limitReason={limitReason}
      wordsLeft={left}
      signature={signature}
      onSignatureChange={setSignatureChoice}
      penName={me?.penName ?? ""}
      titleInputId={titleInputId}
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
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
      <ResponsiveDialog open={sheetOpen} onOpenChange={setSheetOpen}>
        <ResponsiveDialogContent initialFocus={`#${titleInputId}`}>
          <ResponsiveDialogTitle>start a thread</ResponsiveDialogTitle>
          {fields}
          <div className="flex items-center justify-end gap-3">
            <ResponsiveDialogClose variant="quiet">cancel</ResponsiveDialogClose>
            <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
              open thread
            </Button>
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
