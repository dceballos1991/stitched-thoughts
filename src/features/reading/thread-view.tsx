"use client";

// ThreadView: "card" in the feed (meta, title when there is one, whole stitches
// to ~90 words, links out), "full" on /t/[id] (back link, whole thread, knot
// it row for the opener, composer). Text, title and meta share one left edge;
// the seam and knots hang in the 3.5rem margin to its left (pl-14 / gutter).
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Bookmark } from "lucide-react";
import { canKnot, visibleStitches } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import {
  Button,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  Toggle,
  useToast,
} from "@/ui";
import { StitchComposer } from "@/features/compose";
import { ThreadBody } from "./thread-body";
import { FORM_LABELS, ago, cardStitches, errorToastCopy, handsLabel } from "./format";

const EDGE = "pl-14";

function MetaLine({
  thread,
  now,
  me,
  linkTime = false,
}: {
  thread: Thread;
  now: string;
  me: Me | null;
  linkTime?: boolean;
}) {
  const visible = visibleStitches(thread, me);
  const last = visible[visible.length - 1] ?? thread.stitches[thread.stitches.length - 1];
  const when = ago(last?.createdAt ?? thread.createdAt, now).long;
  const parts: { text: string; link?: boolean }[] = [
    { text: FORM_LABELS[thread.form] },
    { text: handsLabel({ ...thread, stitches: visible }) },
    { text: when, link: linkTime },
  ];
  if (thread.knottedAt !== null) {
    parts.push({ text: "knotted" });
  }
  return (
    <p className="font-mono text-meta text-ink-faint">
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden="true"> · </span> : null}
          {part.link ? (
            <Link
              href={`/t/${thread.id}`}
              className="inline-flex items-center underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline pointer-coarse:-my-3 pointer-coarse:py-3"
            >
              {part.text}
            </Link>
          ) : (
            part.text
          )}
        </span>
      ))}
    </p>
  );
}

const quietLink =
  "inline-flex min-h-11 items-center gap-2 font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

function hasTitle(thread: Thread): boolean {
  return thread.title !== null && thread.title !== "";
}

function CardThread({ thread }: { thread: Thread }) {
  const client = useClient();
  const toast = useToast();
  const { me, now } = useStitched((state) => ({ me: state.me, now: state.now }));
  const visible = visibleStitches(thread, me);
  const { stitches, hasMore, moreCount } = cardStitches(thread, visible);
  const isOpen = thread.knottedAt === null;
  const kept = me !== null && me.keeps.includes(thread.id);
  const titled = hasTitle(thread);

  return (
    <article>
      <div className={`flex items-start justify-between gap-4 ${EDGE}`}>
        <MetaLine thread={thread} now={now} me={me} linkTime={!titled} />
        {me !== null ? (
          <Toggle
            aria-label="Keep"
            pressed={kept}
            className="shrink-0"
            onPressedChange={async () => {
              try {
                await client.toggleKeep(thread.id);
              } catch (error) {
                toast(errorToastCopy(error));
              }
            }}
          >
            <Bookmark
              className={`size-4 ${kept ? "fill-current" : ""}`}
              strokeWidth={1.25}
              aria-hidden="true"
            />
          </Toggle>
        ) : null}
      </div>

      {titled ? (
        <h2 className={`mt-2 font-serif text-title text-ink ${EDGE}`}>
          <Link
            href={`/t/${thread.id}`}
            className="underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
          >
            {thread.title}
          </Link>
        </h2>
      ) : null}

      <div className="mt-3">
        <ThreadBody thread={thread} stitches={stitches} me={me} client={client} now={now} />
      </div>

      {hasMore || isOpen ? (
        <div className={`mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 ${EDGE}`}>
          {hasMore ? (
            <Link href={`/t/${thread.id}`} className={quietLink}>
              {`+ ${moreCount} more ${moreCount === 1 ? "stitch" : "stitches"} · read the whole thread`}
            </Link>
          ) : null}
          {isOpen ? (
            <Link href={{ pathname: `/t/${thread.id}`, hash: "add" }} className={quietLink}>
              add a stitch
            </Link>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function KnotButton({ thread }: { thread: Thread }) {
  const client = useClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);

  return (
    <ResponsiveDialog open={open} onOpenChange={setOpen}>
      <ResponsiveDialogTrigger variant="secondary">knot it</ResponsiveDialogTrigger>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>knot this thread?</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          it will be complete and no one can add to it.
        </ResponsiveDialogDescription>
        <div className="flex items-center justify-end gap-3">
          <ResponsiveDialogClose variant="quiet">keep writing</ResponsiveDialogClose>
          <Button
            variant="primary"
            onClick={async () => {
              try {
                await client.knot(thread.id);
                setOpen(false);
              } catch (error) {
                toast(errorToastCopy(error));
              }
            }}
          >
            knot it
          </Button>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function FullThread({ thread }: { thread: Thread }) {
  const client = useClient();
  const { me, now } = useStitched((state) => ({ me: state.me, now: state.now }));
  const visible = visibleStitches(thread, me);
  const stitches = visible.map((stitch, index) => ({ stitch, index }));
  const titled = hasTitle(thread);

  return (
    <article>
      <div className={EDGE}>
        <Link href="/" className={quietLink}>
          <ArrowLeft className="size-4" strokeWidth={1.25} aria-hidden="true" />
          back to all threads
        </Link>
      </div>

      <div className={`mt-8 ${EDGE}`}>
        <MetaLine thread={thread} now={now} me={me} />
      </div>

      {titled ? (
        <h1 className={`mt-2 font-serif text-title text-ink ${EDGE}`}>{thread.title}</h1>
      ) : null}

      <div className="mt-4">
        <ThreadBody thread={thread} stitches={stitches} me={me} client={client} now={now} />
      </div>

      {canKnot(thread, me) ? (
        <div
          className={`mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-rule pt-5 ${EDGE}`}
        >
          <p className="font-mono text-ui text-ink-soft">
            You opened this thread. Knot it when it feels complete.
          </p>
          <KnotButton thread={thread} />
        </div>
      ) : null}

      <div id="add" className="mt-12 scroll-mt-24">
        <StitchComposer thread={thread} />
      </div>
    </article>
  );
}

export function ThreadView(props: { thread: Thread; variant: "card" | "full" }): React.ReactNode {
  return props.variant === "card" ? (
    <CardThread thread={props.thread} />
  ) : (
    <FullThread thread={props.thread} />
  );
}
