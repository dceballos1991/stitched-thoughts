"use client";

// ShareButton: a quiet share control for a thread. Opens the share sheet with
// copy link, the native share sheet when the browser offers it, and a PNG
// image card generated on the device (see render-card.ts).
import { useEffect, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import type { Thread } from "@/domain/types";
import {
  Button,
  IconButton,
  Input,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  Text,
  useSoundOptional,
  useToast,
} from "@/ui";
import { cardFileName, cardHeading, renderCardBlob } from "./render-card";

function threadUrl(threadId: string): string {
  return `${window.location.origin}/t/${threadId}`;
}

function downloadImage(url: string, fileName: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function ShareButton({ thread }: { thread: Thread }): React.ReactNode {
  const toast = useToast();
  const sound = useSoundOptional();
  const [open, setOpen] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [includeHandMarks, setIncludeHandMarks] = useState(false);
  const previewUrlRef = useRef<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setCanNativeShare(typeof navigator !== "undefined" && "share" in navigator);
      setLinkUrl(threadUrl(thread.id));
      setIncludeHandMarks(false);
    }
    setOpen(next);
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const heading = cardHeading(thread).text;

  const handleCopyLink = async () => {
    try {
      const clipboard = navigator.clipboard;
      if (clipboard === undefined) {
        throw new Error("clipboard unavailable");
      }
      await clipboard.writeText(threadUrl(thread.id));
      sound?.play("share");
      toast("link copied.");
    } catch {
      sound?.play("error");
      toast("couldn't copy the link. try again.");
    }
  };

  const handleNativeShare = async () => {
    try {
      const data: ShareData = { url: threadUrl(thread.id) };
      if (heading !== "") {
        data.title = heading;
      }
      await navigator.share(data);
      sound?.play("share");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        return;
      }
      sound?.play("error");
      toast("couldn't share. try again.");
    }
  };

  const handleSaveImage = async () => {
    setBusy(true);
    try {
      const blob = await renderCardBlob(thread, { includeHandMarks });
      const url = URL.createObjectURL(blob);
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = url;
      setPreviewUrl(url);
      downloadImage(url, cardFileName(thread));
      sound?.play("share");
      toast("image saved.");
    } catch {
      sound?.play("error");
      toast("couldn't make the image. try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <IconButton aria-label="share this thread" onClick={() => handleOpenChange(true)}>
        <Share2 className="size-4" strokeWidth={1.25} aria-hidden="true" />
      </IconButton>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>share</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          copy a link, share, or save an image of this thread.
        </ResponsiveDialogDescription>
        {linkUrl !== null ? (
          <Input
            aria-label="thread link"
            readOnly
            value={linkUrl}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            className="font-mono text-meta text-ink-soft"
          />
        ) : null}
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
          <input
            type="checkbox"
            checked={includeHandMarks}
            onChange={(event) => setIncludeHandMarks(event.target.checked)}
            className="size-4 shrink-0 cursor-pointer accent-ink"
          />
          include hand marks
        </label>
        <div className="flex flex-col gap-2">
          <Button variant="secondary" className="w-full justify-start" disabled={busy} onClick={handleCopyLink}>
            copy link
          </Button>
          {canNativeShare ? (
            <Button variant="secondary" className="w-full justify-start" disabled={busy} onClick={handleNativeShare}>
              share...
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className="w-full justify-start"
            disabled={busy}
            aria-busy={busy}
            onClick={handleSaveImage}
          >
            {busy ? "making the image..." : "save as image"}
          </Button>
        </div>
        {previewUrl !== null ? (
          <div className="flex flex-col gap-2">
            <Text variant="micro">image</Text>
            {/* blob preview of the generated card; next/image cannot optimise it */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={`share image of this thread${heading !== "" ? `: ${heading}` : ""}`}
              className="w-full rounded-xs border border-rule bg-paper"
            />
          </div>
        ) : null}
        <div className="flex items-center justify-end">
          <ResponsiveDialogClose variant="quiet">close</ResponsiveDialogClose>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
