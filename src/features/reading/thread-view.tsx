"use client";

// ThreadView: "card" in the feed (meta, title, body to ~90 words, links out),
// "full" on /t/[id] (back link, whole thread, composer, knot it).
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Bookmark } from "lucide-react";
import { canKnot } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Toggle,
} from "@/ui";
import { StitchComposer } from "@/features/compose";
import { ThreadBody } from "./thread-body";
import { FORM_LABELS, ago, cardStitches, handsLabel, openingWords } from "./format";

function MetaLine({ thread, now }: { thread: Thread; now: string }) {
  const last = thread.stitches[thread.stitches.length - 1];
  const when = ago(last?.createdAt ?? thread.createdAt, now).long;
  const parts = [FORM_LABELS[thread.form], handsLabel(thread), when];
  if (thread.knottedAt !== null) {
    parts.push("knotted");
  }
  return (
    <p className="font-mono text-meta text-ink-faint">
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden="true"> · </span> : null}
          {part}
        </span>
      ))}
    </p>
  );
}

const quietLink =
  "inline-flex items-center gap-2 font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

function CardThread({ thread }: { thread: Thread }) {
  const client = useClient();
  const { me, now } = useStitched((state) => ({ me: state.me, now: state.now }));
  const { stitches, hasMore } = cardStitches(thread);
  const isOpen = thread.knottedAt === null;
  const kept = me !== null && me.keeps.includes(thread.id);

  return (
    <article>
      <div className="flex items-start justify-between gap-4">
        <MetaLine thread={thread} now={now} />
        {me !== null ? (
          <Toggle
            aria-label="Keep"
            pressed={kept}
            className="h-8 shrink-0 px-2"
            onPressedChange={() => {
              void client.toggleKeep(thread.id).catch(() => {});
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

      <h2 className="mt-2 font-serif text-title text-ink">
        <Link
          href={`/t/${thread.id}`}
          className="underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
        >
          {thread.title !== null && thread.title !== "" ? (
            thread.title
          ) : (
            <span className="italic">{openingWords(thread)}</span>
          )}
        </Link>
      </h2>

      <div
        className="relative mt-3"
        style={
          hasMore
            ? { maskImage: "linear-gradient(to bottom, black 55%, transparent 98%)" } // tokens-ok
            : undefined
        }
      >
        <ThreadBody thread={thread} stitches={stitches} me={me} client={client} now={now} />
      </div>

      {hasMore || isOpen ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          {hasMore ? (
            <Link href={`/t/${thread.id}`} className={quietLink}>
              read the whole thread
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
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(next)}>
      <DialogTrigger variant="secondary">knot it</DialogTrigger>
      <DialogBackdrop />
      <DialogContent>
        <DialogTitle>Knot this thread?</DialogTitle>
        <DialogDescription>It will be complete and no one can add to it.</DialogDescription>
        <div className="flex items-center justify-end gap-3">
          <DialogClose variant="quiet">Keep writing</DialogClose>
          <Button
            variant="primary"
            onClick={async () => {
              await client.knot(thread.id).catch(() => {});
              setOpen(false);
            }}
          >
            knot it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FullThread({ thread }: { thread: Thread }) {
  const client = useClient();
  const { me, now } = useStitched((state) => ({ me: state.me, now: state.now }));
  const stitches = thread.stitches.map((stitch, index) => ({ stitch, index }));

  return (
    <article>
      <Link href="/" className={quietLink}>
        <ArrowLeft className="size-4" strokeWidth={1.25} aria-hidden="true" />
        Back to all threads
      </Link>

      <div className="mt-8">
        <MetaLine thread={thread} now={now} />
      </div>

      <h1 className="mt-2 font-serif text-title text-ink">
        {thread.title !== null && thread.title !== "" ? (
          thread.title
        ) : (
          <span className="italic">{openingWords(thread)}</span>
        )}
      </h1>

      <div className="mt-4">
        <ThreadBody thread={thread} stitches={stitches} me={me} client={client} now={now} />
      </div>

      <div id="add" className="mt-12 scroll-mt-24">
        <StitchComposer thread={thread} />
      </div>

      {canKnot(thread, me) ? (
        <div className="mt-10 flex justify-end">
          <KnotButton thread={thread} />
        </div>
      ) : null}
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
