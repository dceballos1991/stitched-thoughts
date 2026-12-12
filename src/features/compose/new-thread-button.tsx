"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import { countWords, STITCH_MAX_WORDS, TITLE_MAX_WORDS, wordsLeftToday } from "@/domain/rules";
import type { Form, Signature } from "@/domain/types";
import { SignInDialog } from "@/features/me";
import {
  Button,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  useToast,
} from "@/ui";
import { composeErrorCopy, NO_WORDS_COPY, stitchLimitReason } from "./controls";
import { NewThreadForm } from "./new-thread-form";

/**
 * The "write" entry point used in the header and the empty feed; opens the
 * new-thread sheet (Dialog desktop, Drawer phone). The "seed" variant is the
 * seed strip's quiet start link; with `startWithSeed` the sheet opens with
 * "use today's seed" on.
 */
export function NewThreadButton({
  variant = "header",
  startWithSeed = false,
}: {
  variant?: "header" | "inline" | "seed";
  startWithSeed?: boolean;
}): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const router = useRouter();
  const me = useStitched((state) => state.me);
  const seed = useStitched((state) => state.seed);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [form, setForm] = useState<Form>("fragment");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(null);
  const [useSeedChoice, setUseSeedChoice] = useState(false);
  const [publishing, setPublishing] = useState(false);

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
    if (startWithSeed) {
      setUseSeedChoice(true);
    }
    if (me === null) {
      setSignInOpen(true);
    } else if (spoolEmpty) {
      /* At 0 words left the entry point explains instead of opening a dead form (code#21). */
      toast(NO_WORDS_COPY);
    } else {
      setSheetOpen(true);
    }
  }

  async function publish() {
    if (!canPublish || me === null) {
      return;
    }
    setPublishing(true);
    try {
      const trimmedTitle = title.trim();
      const thread = await client.openThread({
        form,
        title: trimmedTitle === "" ? null : trimmedTitle,
        text: text.trim(),
        signature,
        useSeed: useSeedChoice,
      });
      setSheetOpen(false);
      setText("");
      setTitle("");
      setUseSeedChoice(false);
      toast("thread opened. others can stitch to it now.");
      router.push(`/t/${thread.id}`);
    } catch (error) {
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
      useSeed={useSeedChoice}
      onUseSeedChange={setUseSeedChoice}
      count={count}
      limit={limit}
      limitReason={limitReason}
      wordsLeft={left}
      signature={signature}
      onSignatureChange={setSignatureChoice}
      penName={me?.penName ?? ""}
    />
  );

  return (
    <>
      {variant === "seed" ? (
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={openSheet}>
          {seed !== "" ? `start one on ${seed}` : "start one on today’s seed"}
        </Button>
      ) : variant === "inline" ? (
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={openSheet}>
          Start a thread.
        </Button>
      ) : (
        <Button type="button" variant="primary" size="sm" aria-haspopup="dialog" onClick={openSheet}>
          write
        </Button>
      )}
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
      <ResponsiveDialog open={sheetOpen} onOpenChange={setSheetOpen}>
        <ResponsiveDialogContent>
          <ResponsiveDialogTitle>Open a thread</ResponsiveDialogTitle>
          {fields}
          <div className="flex items-center justify-end gap-3">
            <ResponsiveDialogClose variant="quiet">close</ResponsiveDialogClose>
            <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
              open thread
            </Button>
          </div>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}
