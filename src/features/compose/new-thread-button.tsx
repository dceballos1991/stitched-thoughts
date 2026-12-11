"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import { countWords, STITCH_MAX_WORDS, TITLE_MAX_WORDS, wordsLeftToday } from "@/domain/rules";
import type { Form, Signature } from "@/domain/types";
import { SignInDialog } from "@/features/me";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  useToast,
} from "@/ui";
import { NewThreadForm } from "./new-thread-form";
import { useMediaQuery } from "./use-media-query";

const NARROW_QUERY = "(pointer: coarse), (max-width: 639px)";

/** The "write" entry point used in the header and the empty feed; opens the new-thread sheet (Dialog desktop, Drawer phone). */
export function NewThreadButton({ variant = "header" }: { variant?: "header" | "inline" }): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const router = useRouter();
  const me = useStitched((state) => state.me);
  const seed = useStitched((state) => state.seed);
  const narrow = useMediaQuery(NARROW_QUERY);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [form, setForm] = useState<Form>("fragment");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(null);
  const [publishing, setPublishing] = useState(false);

  const signature: Signature = signatureChoice ?? me?.lastSignature ?? "anonymous";
  const count = countWords(text);
  const left = wordsLeftToday(me);
  const titleOver = countWords(title) > TITLE_MAX_WORDS;
  const overLimit = count > STITCH_MAX_WORDS || count > left;
  const canPublish = count > 0 && !overLimit && !titleOver && !publishing;

  function openSheet() {
    if (me === null) {
      setSignInOpen(true);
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
      });
      setSheetOpen(false);
      setText("");
      setTitle("");
      toast("Thread opened. Others can stitch to it now.");
      router.push(`/t/${thread.id}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not open the thread.");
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
      titleOver={titleOver}
      text={text}
      onTextChange={setText}
      seed={seed}
      count={count}
      wordsLeft={left}
      signature={signature}
      onSignatureChange={setSignatureChoice}
      penName={me?.penName ?? ""}
    />
  );

  return (
    <>
      {variant === "inline" ? (
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={openSheet}>
          Start a thread.
        </Button>
      ) : (
        <Button type="button" variant="primary" size="sm" aria-haspopup="dialog" onClick={openSheet}>
          write
        </Button>
      )}
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
      {narrow ? (
        <Drawer open={sheetOpen} onOpenChange={(next) => setSheetOpen(next)}>
          <DrawerBackdrop />
          <DrawerContent>
            <DrawerHandle aria-label="Resize sheet" />
            <DrawerTitle>Open a thread</DrawerTitle>
            {fields}
            <div className="flex items-center justify-end gap-3">
              <DrawerClose variant="quiet">close</DrawerClose>
              <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
                open thread
              </Button>
            </div>
          </DrawerContent>
        </Drawer>
      ) : (
        <Dialog open={sheetOpen} onOpenChange={(next) => setSheetOpen(next)}>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>Open a thread</DialogTitle>
            {fields}
            <div className="flex items-center justify-end gap-3">
              <DialogClose variant="quiet">close</DialogClose>
              <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
                open thread
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
