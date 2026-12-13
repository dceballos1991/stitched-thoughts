"use client";

// Share slips. The thread sheet opens on a paper slip preview (seam, dyes,
// bylines), labelled as showing everyone's words. Saving the slip as an
// image is the sheet's one filled primary action, docked in a sticky
// footer (right on wide dialogs, full-width at the foot of phone sheets);
// copy link, the system share sheet (with the slip image when the browser
// allows files), and copy as text stand as quiet secondary actions above
// it. On an open thread it also offers an
// outside invite: "ask someone for the next stitch" with an editable line
// and a link that lands on the composer. A knot note can share one stitch
// as a narrow slip: its words, its byline as authored, "stitch 3 of 7".
import { useEffect, useMemo, useRef, useState } from "react";
import { isFull, threadColors, visibleStitches } from "@/domain/rules";
import type { Me, Stitch, Thread } from "@/domain/types";
import {
  Button,
  Checkbox,
  CheckboxIndicator,
  Glyph,
  IconButton,
  Input,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  Text,
  useIsNarrow,
  useSoundOptional,
  useToast,
  type SoundApi,
} from "@/ui";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  cardByline,
  cardFileName,
  cardHeading,
  renderCardBlob,
  renderStitchCardBlob,
  selectCardStitches,
  stitchCardFileName,
  stitchShareText,
  threadShareText,
} from "./render-card";

function threadUrl(threadId: string): string {
  return `${window.location.origin}/t/${threadId}`;
}

function nextUrl(threadId: string): string {
  return `${window.location.origin}/t/${threadId}?next`;
}

function downloadImage(url: string, fileName: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function copyText(text: string, sound: SoundApi | null, toast: (msg: string) => void, failureCopy: string): Promise<boolean> {
  try {
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) {
      throw new Error("clipboard unavailable");
    }
    await clipboard.writeText(text);
    sound?.play("share");
    return true;
  } catch {
    sound?.play("error");
    toast(failureCopy);
    return false;
  }
}

/**
 * The thread slip as it will travel: heading, whole stitches, bylines.
 * No height cap of its own (F4): the preview used to scroll inside a
 * max-h-48 box and clip mid-sentence at its bottom edge. Whole
 * stitches now stand whole and the sheet itself scrolls instead.
 */
function ThreadSlipPreview({ thread }: { thread: Thread }): React.ReactNode {
  const colors = threadColors(thread);
  const heading = cardHeading(thread);
  const { stitches, hasMore, moreCount } = selectCardStitches(thread);
  return (
    <div
      data-share-preview="thread"
      className="flex shrink-0 flex-col gap-3 rounded-xs border border-rule bg-paper-raised bg-texture-paper p-4"
    >
      {heading.text !== "" ? (
        <p
          className={
            heading.isTitle
              ? "font-serif text-title text-ink"
              : "font-serif text-title text-ink italic"
          }
        >
          {heading.text}
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        {stitches.map((stitch) => {
          const byline = cardByline(stitch);
          return (
            <div key={stitch.id} data-thread={colors.get(stitch.hand) ?? 1} className="flex gap-3">
              <span aria-hidden="true" className="mt-1.5 size-2.5 shrink-0 rounded-full bg-thread" />
              <div className="min-w-0">
                <p className="font-serif text-piece wrap-anywhere text-ink">{stitch.text}</p>
                <p
                  className={
                    byline.anonymous
                      ? "mt-1 font-mono text-meta text-ink-faint"
                      : "mt-1 font-mono text-meta text-thread"
                  }
                >
                  {byline.text}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      {hasMore ? (
        <p className="font-mono text-meta text-ink-faint">
          {`+ ${moreCount} more ${moreCount === 1 ? "stitch" : "stitches"} · read the whole thread`}
        </p>
      ) : null}
    </div>
  );
}

/** The narrow stitch slip: only those words, its knot, its byline as authored. */
function StitchSlipPreview({
  thread,
  stitch,
  position,
  total,
}: {
  thread: Thread;
  stitch: Stitch;
  position: number;
  total: number;
}): React.ReactNode {
  const color = threadColors(thread).get(stitch.hand) ?? 1;
  const byline = cardByline(stitch);
  return (
    <div
      data-share-preview="stitch"
      data-thread={color}
      className="mx-auto flex w-full max-w-72 flex-col gap-3 rounded-xs border border-rule bg-paper-raised bg-texture-paper p-4"
    >
      <p className="font-mono text-meta text-ink-faint">{`stitch ${position} of ${total}`}</p>
      <div className="flex gap-3">
        <span aria-hidden="true" className="mt-1.5 size-2.5 shrink-0 rounded-full bg-thread" />
        <p className="min-w-0 font-serif text-piece wrap-anywhere text-ink">{stitch.text}</p>
      </div>
      <p
        className={
          byline.anonymous
            ? "pl-5 font-mono text-meta text-ink-faint"
            : "pl-5 font-mono text-meta text-thread"
        }
      >
        {byline.text}
      </p>
    </div>
  );
}

/**
 * The slip's one primary action, docked at the sheet foot (the shared
 * footer pattern of the compose sheets: -bottom-6/-mb-6 drops the dock
 * through the sheet's own pb-safe-6 so pb-safe-4 owns the bottom air,
 * and the dock stays pinned while the sheet scrolls). Right-aligned on
 * wide dialogs; full-width on phone sheets, where the narrow query is
 * the same one that picks the drawer presentation.
 */
function SharePrimaryFooter({
  busy,
  onSaveImage,
}: {
  busy: boolean;
  onSaveImage: () => void;
}): React.ReactNode {
  const narrow = useIsNarrow();
  return (
    <div className="sticky -bottom-6 z-10 -mb-6 border-t border-rule bg-paper-raised pt-4 pb-safe-4">
      <div className={narrow ? undefined : "flex justify-end"}>
        <Button
          variant="primary"

          className={narrow ? "w-full" : undefined}
          disabled={busy}
          aria-busy={busy}
          onClick={onSaveImage}
        >
          <Glyph name="download" />
          {busy ? "making the image..." : "save as image"}
        </Button>
      </div>
    </div>
  );
}

export type ShareButtonProps = {
  thread: Thread;
  /** the reader; their blocked hands never travel in a slip (code#5) */
  me?: Me | null;
  /** controlled open state (used to offer the slip right after knotting) */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** render the sheet without its trigger (controlled use) */
  hideTrigger?: boolean;
  /** opened because the thread was just knotted */
  justKnotted?: boolean;
  /** show the word "share" beside the glyph (the full thread's action
   * row, where text links stand beside icon toggles — F11) */
  withLabel?: boolean;
  /** extra trigger classes (the thread header rides its meta row at
   * meta size; the footer rows keep the shared 44px height) */
  triggerClassName?: string;
};

export function ShareButton({
  thread,
  me = null,
  open: openProp,
  onOpenChange,
  hideTrigger = false,
  justKnotted = false,
  withLabel = false,
  triggerClassName,
}: ShareButtonProps): React.ReactNode {
  const toast = useToast();
  const sound = useSoundOptional();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = openProp ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [includeHandMarks, setIncludeHandMarks] = useState(false);
  const [inviteLine, setInviteLine] = useState("write a few words with me.");
  const previewUrlRef = useRef<string | null>(null);

  /* Opening (by trigger or by the parent, after knotting) resets the
     marks choice and the invitation line; derived values need no effect.
     The saved-image preview is session-scoped too (code#16): a stale
     slip from a previous open must not show. */
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setIncludeHandMarks(false);
      setInviteLine("write a few words with me.");
      setPreviewUrl(null);
    }
  }
  /* Blocked hands stay out of the preview, the copied text and the image
     (code#5) — filtered once here, at the boundary. */
  const visibleThread = useMemo(
    () => ({ ...thread, stitches: visibleStitches(thread, me) }),
    [thread, me],
  );
  const canNativeShare = open && typeof navigator !== "undefined" && "share" in navigator;
  const linkUrl = open ? threadUrl(thread.id) : null;

  useEffect(() => {
    return () => {
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  /* The stale preview URL is revoked once the sheet has reopened without
     it (code#16); the state reset above already keeps it off screen. */
  useEffect(() => {
    if (open && previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, [open]);

  const heading = cardHeading(visibleThread).text;
  /* The slip carries whole stitches up to the card slice; past that
     the preview itself says how many more there are (F4), so the
     "shows everyone's words." caption stands only when nothing was
     sliced out of the preview. */
  const slipHasMore = selectCardStitches(visibleThread).hasMore;
  const offerInvite = thread.knottedAt === null && !isFull(thread);

  const handleCopyLink = async () => {
    if (await copyText(threadUrl(thread.id), sound, toast, "couldn't copy the link. try again.")) {
      toast("link copied.");
    }
  };

  const handleCopyText = async () => {
    const text = threadShareText(visibleThread, threadUrl(thread.id));
    if (await copyText(text, sound, toast, "couldn't copy the text. try again.")) {
      toast("copied as text.");
    }
  };

  const handleNativeShare = async () => {
    try {
      const url = threadUrl(thread.id);
      let file: File | null = null;
      try {
        const blob = await renderCardBlob(visibleThread, { includeHandMarks });
        file = new File([blob], cardFileName(visibleThread), { type: "image/png" });
      } catch {
        file = null;
      }
      const data: ShareData =
        file !== null &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
          ? {
              files: [file],
              ...(heading !== "" ? { title: heading } : {}),
              text: threadShareText(visibleThread, url),
            }
          : { url, ...(heading !== "" ? { title: heading } : {}) };
      await navigator.share(data);
      sound?.play("share");
    } catch (error) {
      if (isAbort(error)) {
        return;
      }
      sound?.play("error");
      toast("couldn't share. try again.");
    }
  };

  const handleSaveImage = async () => {
    setBusy(true);
    try {
      const blob = await renderCardBlob(visibleThread, { includeHandMarks });
      const url = URL.createObjectURL(blob);
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = url;
      setPreviewUrl(url);
      downloadImage(url, cardFileName(visibleThread));
      sound?.play("share");
      toast("image saved.");
    } catch {
      sound?.play("error");
      toast("couldn't make the image. try again.");
    } finally {
      setBusy(false);
    }
  };

  const inviteText = () => {
    const line = inviteLine.trim();
    return line === "" ? nextUrl(thread.id) : `${line} ${nextUrl(thread.id)}`;
  };

  const handleCopyInvite = async () => {
    if (await copyText(inviteText(), sound, toast, "couldn't copy the invite. try again.")) {
      toast("invite copied.");
    }
  };

  const handleShareInvite = async () => {
    try {
      const line = inviteLine.trim();
      await navigator.share({
        url: nextUrl(thread.id),
        ...(heading !== "" ? { title: heading } : {}),
        ...(line === "" ? {} : { text: line }),
      });
      sound?.play("share");
    } catch (error) {
      if (isAbort(error)) {
        return;
      }
      sound?.play("error");
      toast("couldn't share. try again.");
    }
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={setOpen}>
      {hideTrigger ? null : (
        <ResponsiveDialogTrigger
          render={
            withLabel ? (
              /* Labelled share is a role-3 text action at meta size:
                 ink, fine rule at rest. The share glyph stays (the
                 colour-audit icon rule protects it on the header
                 "share." and on "share this thread."). The thread-end
                 repeat is the role-2 secondary button instead. */
              <Button
                type="button"
                variant="quiet"
                size="sm"
                className={triggerClassName ?? undefined}
                aria-label="share this thread"
              >
                <Glyph name="share" />
                share.
              </Button>
            ) : (
              <IconButton
                aria-label="share this thread"
                className={`min-h-11 min-w-11 ${triggerClassName ?? ""}`}
              >
                <Glyph name="share" />
              </IconButton>
            )
          }
        />
      )}
      <ResponsiveDialogContent>
        {/* A close beside the title stays reachable without scrolling
            the sheet, at every width (flows#4, audit R5). */}
        <div className="flex items-center justify-between gap-4">
          <ResponsiveDialogTitle>share</ResponsiveDialogTitle>
          <div className="flex items-center justify-end">
            <ResponsiveDialogClose variant="quiet" className="min-h-11">
              close
            </ResponsiveDialogClose>
          </div>
        </div>
        <ResponsiveDialogDescription>
          {justKnotted
            ? "knotted. here is the slip, if you would like to pass it on."
            : "save an image of this thread, copy the link, or share it."}
        </ResponsiveDialogDescription>
        {/* The slip preview is capped (audit R1) so the sharing
            actions sit within reach instead of a screen of scroll. */}
        <div className="max-h-96 shrink-0 overflow-hidden mask-fade-b">
          <ThreadSlipPreview thread={visibleThread} />
        </div>
        {slipHasMore ? null : (
          <Text variant="meta" className="text-ink-faint">
            {"shows everyone's words."}
          </Text>
        )}
        {linkUrl !== null ? (
          <Input
            aria-label="thread link"
            readOnly
            value={linkUrl}
            onFocus={(event) => {
              event.currentTarget.select();
              event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
            }}
            onClick={(event) => event.currentTarget.select()}
            className="mask-fade-r font-mono text-meta text-ink-soft selection:bg-ink-wash selection:text-ink"
          />
        ) : null}
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
          <Checkbox
            checked={includeHandMarks}
            onCheckedChange={(next) => setIncludeHandMarks(next === true)}
            aria-label="include hand marks"
          >
            <CheckboxIndicator />
          </Checkbox>
          include hand marks
        </label>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <Button
            variant="quiet"
            size="md"

            className="-ml-3 px-3 pointer-coarse:min-h-11"
            disabled={busy}
            onClick={handleCopyLink}
          >
            copy link
          </Button>
          {canNativeShare ? (
            <Button
              variant="quiet"
              size="md"

              className="-ml-3 px-3 pointer-coarse:min-h-11"
              disabled={busy}
              onClick={handleNativeShare}
            >
              share...
            </Button>
          ) : null}
          <Button
            variant="quiet"
            size="md"

            className="-ml-3 px-3 pointer-coarse:min-h-11"
            disabled={busy}
            onClick={handleCopyText}
          >
            copy as text
          </Button>
        </div>
        {offerInvite ? (
          <div className="flex flex-col gap-2 border-t border-rule pt-3">
            <label htmlFor="share-invite-line" className="font-mono text-meta text-ink-soft">
              ask someone for the next stitch
            </label>
            <Input
              id="share-invite-line"
              aria-label="invitation line"
              value={inviteLine}
              onValueChange={setInviteLine}
              placeholder="write a few words with me."
              maxLength={120}
            />
            <Input
              aria-label="invite link"
              readOnly
              value={linkUrl !== null ? `${linkUrl}?next` : ""}
              onFocus={(event) => {
                event.currentTarget.select();
                event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
              }}
              onClick={(event) => event.currentTarget.select()}
              className="mask-fade-r font-mono text-meta text-ink-soft selection:bg-ink-wash selection:text-ink"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="justify-start" disabled={busy} onClick={handleCopyInvite}>
                copy invite
              </Button>
              {canNativeShare ? (
                <Button variant="secondary" className="justify-start" disabled={busy} onClick={handleShareInvite}>
                  share invite...
                </Button>
              ) : null}
            </div>
            <Text variant="meta" className="text-ink-faint">
              it lands on the composer. reading needs no account.
            </Text>
          </div>
        ) : null}
        {previewUrl !== null ? (
          <div className="flex flex-col gap-2">
            <Text variant="micro">image</Text>
            {/* blob preview of the generated card; next/image cannot optimise it */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={`share image of this thread${heading !== "" ? `: ${heading}` : ""}`}
              width={CARD_WIDTH}
              height={CARD_HEIGHT}
              className="w-full rounded-xs border border-rule bg-paper"
            />
          </div>
        ) : null}
        <SharePrimaryFooter busy={busy} onSaveImage={handleSaveImage} />
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

export function ShareStitchButton({
  thread,
  stitch,
  index,
  total,
  me = null,
  onOpenChange,
}: {
  thread: Thread;
  stitch: Stitch;
  /** 0-based position within the visible thread */
  index: number;
  total: number;
  /** the reader; colours recompute over their visible thread (code#5) */
  me?: Me | null;
  /** notified alongside the sheet's own state (the note hides while open, flows#6) */
  onOpenChange?: (open: boolean) => void;
}): React.ReactNode {
  const toast = useToast();
  const sound = useSoundOptional();
  const [open, setOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const previewUrlRef = useRef<string | null>(null);
  const position = index + 1;
  const canNativeShare = open && typeof navigator !== "undefined" && "share" in navigator;
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const visibleThread = useMemo(
    () => ({ ...thread, stitches: visibleStitches(thread, me) }),
    [thread, me],
  );
  /* The saved-image preview is scoped to one open of the sheet (code#16). */
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPreviewUrl(null);
    }
  }
  useEffect(() => {
    if (open && previewUrlRef.current !== null) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const handleCopyText = async () => {
    const text = stitchShareText(stitch, position, total, threadUrl(thread.id));
    if (await copyText(text, sound, toast, "couldn't copy the text. try again.")) {
      toast("copied as text.");
    }
  };

  const handleNativeShare = async () => {
    try {
      await navigator.share({
        title: `stitch ${position} of ${total}`,
        text: stitchShareText(stitch, position, total, threadUrl(thread.id)),
      });
      sound?.play("share");
    } catch (error) {
      if (isAbort(error)) {
        return;
      }
      sound?.play("error");
      toast("couldn't share. try again.");
    }
  };

  const handleSaveImage = async () => {
    setBusy(true);
    try {
      const blob = await renderStitchCardBlob(visibleThread, stitch, position, total);
      const url = URL.createObjectURL(blob);
      if (previewUrlRef.current !== null) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = url;
      setPreviewUrl(url);
      downloadImage(url, stitchCardFileName(position, total));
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
      <ResponsiveDialogTrigger
        render={
          <Button
            type="button"
            variant="quiet"
            size="sm"

            className="-ml-3 px-3 pointer-coarse:min-h-11"
            aria-label={`share this stitch, stitch ${position} of ${total}`}
          >
            share this stitch
          </Button>
        }
      />
      {/* Focus moving into the sheet must not bubble back to the note's
          container and settle (unmount) the note that owns this dialog
          (F1) — the thread body gates its pointer-leave settle on the
          sheet being open as well (cross-package request, build-notes). */}
      <ResponsiveDialogContent
        onBlur={(event) => {
          if (open) {
            event.stopPropagation();
          }
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <ResponsiveDialogTitle>share this stitch</ResponsiveDialogTitle>
          <div className="flex items-center justify-end">
            <ResponsiveDialogClose variant="quiet" className="min-h-11">
              close
            </ResponsiveDialogClose>
          </div>
        </div>
        <ResponsiveDialogDescription>a narrow slip, with only these words.</ResponsiveDialogDescription>
        <StitchSlipPreview thread={visibleThread} stitch={stitch} position={position} total={total} />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {canNativeShare ? (
            <Button
              variant="quiet"
              size="md"

              className="-ml-3 px-3 pointer-coarse:min-h-11"
              disabled={busy}
              onClick={handleNativeShare}
            >
              share...
            </Button>
          ) : null}
          <Button
            variant="quiet"
            size="md"

            className="-ml-3 px-3 pointer-coarse:min-h-11"
            disabled={busy}
            onClick={handleCopyText}
          >
            copy as text
          </Button>
        </div>
        {previewUrl !== null ? (
          <div className="flex flex-col gap-2">
            <Text variant="micro">image</Text>
            {/* blob preview of the generated slip; next/image cannot optimise it */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={`share image of stitch ${position} of ${total}`}
              width={CARD_WIDTH}
              height={CARD_HEIGHT}
              className="w-full rounded-xs border border-rule bg-paper"
            />
          </div>
        ) : null}
        <SharePrimaryFooter busy={busy} onSaveImage={handleSaveImage} />
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

