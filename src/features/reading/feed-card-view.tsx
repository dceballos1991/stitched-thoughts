"use client";

// FeedCardView (plan 14b, R2): a feed/profile card rendered from plan
// 04's FeedCard projection through the same card UI the whole-thread
// ThreadView used — meta line, title, the bounded visible slice as
// the thread body, colophon, keep/share and the add-a-stitch door.
// The slice is the server-assembled per-viewer set (cardSliceCount
// budget, ≤90 word-units and ≤270 graphemes, first stitch whole), so
// no client re-truncation runs here; "+ N more" counts the stitches
// beyond the slice (stitchCount is the full visible count).
//
// The frozen FeedCard carries hand ids only as colour ranks and mark
// ids without mark bodies (D-34), so the synthesized thread stands
// hands up by colour rank and resolves the slice's public marks
// through the client's D-51 lookup: once resolved, the card draws
// them exactly as the full thread page does (colophon and stitch
// note). Until then — or when a mark no longer resolves — the
// colophon shows pen names without drawn marks. No keepCount or
// rank is rendered anywhere (R9).
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { canAddStitch } from "@/domain/rules";
import type { FeedCard, HandMark, Me, Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { STITCH_BLOCK_COPY } from "@/features/compose/controls";
import { ShareButton } from "@/features/share";
import { ThreadBody } from "./thread-body";
import { threadLabel } from "./format";
import { Colophon, DailyLineHead, DailyLineMeta, KeepToggle, MetaLine, quietLink } from "./thread-view";

/** The card as a thread-shaped view model for the shared card pieces. */
export function threadFromCard(
  card: FeedCard,
  me: Me | null,
  marksById?: ReadonlyMap<string, HandMark>,
): Thread {
  return {
    id: card.id,
    form: card.form,
    title: card.title,
    seed: card.seed,
    tags: [...card.tags],
    lang: card.lang,
    /* The given head rides the card beside its counts (D-50); it is
       typeset by DailyLineHead and never counted as a stitch. */
    dailyLineId: card.dailyLineId,
    dailyLineHead: card.dailyLineHead,
    createdAt: card.lastStitchAt,
    knottedAt: card.knottedAt,
    keptByMe: me?.keeps.includes(card.id) ?? false,
    /* Strands (ST0): the card's strands ride through unchanged — the
       slice is the default strand (ST3 draws the split shape). */
    strands: card.strands.map((strand) => ({ ...strand })),
    stitches: card.visibleStitches.map((stitch) => ({
      id: stitch.id,
      threadId: card.id,
      parentStitchId: stitch.parentStitchId,
      hand: `card-hand-${stitch.colorSeq}`,
      signature: stitch.signature,
      penName: stitch.penName,
      isMine: stitch.isMine,
      handMark:
        stitch.signature === "named" && stitch.handMarkId !== null
          ? (marksById?.get(stitch.handMarkId) ?? null)
          : null,
      text: stitch.text,
      createdAt: card.lastStitchAt,
    })),
  };
}

export function FeedCardView({ card }: { card: FeedCard }) {
  const client = useClient();
  const { me, now, readLanguages } = useStitched((state) => ({
    me: state.me,
    now: state.now,
    readLanguages: state.readLanguages,
  }));
  // Resolve this slice's public marks (D-51). The HTTP client has
  // usually primed its cache during the page fetch, so this is a
  // cache hit there; sim/fake clients resolve from their snapshot.
  const markIds = useMemo(
    () => [
      ...new Set(
        card.visibleStitches.flatMap((stitch) =>
          stitch.signature === "named" && stitch.handMarkId !== null
            ? [stitch.handMarkId]
            : [],
        ),
      ),
    ],
    [card],
  );
  const [marksById, setMarksById] = useState<ReadonlyMap<string, HandMark>>(
    new Map(),
  );
  useEffect(() => {
    const fetchMarks = client.fetchHandMarksByIds;
    if (fetchMarks === undefined || markIds.length === 0) {
      return;
    }
    let cancelled = false;
    void fetchMarks
      .call(client, markIds)
      .then((marks) => {
        if (!cancelled && marks.length > 0) {
          setMarksById(new Map(marks.map((mark) => [mark.id, mark])));
        }
      })
      .catch(() => {
        // Name-only colophon: the pre-D-51 rendering is the fallback.
      });
    return () => {
      cancelled = true;
    };
  }, [client, markIds]);

  const thread = threadFromCard(card, me, marksById);
  const titled = card.title !== null && card.title !== "";
  const gate = canAddStitch(thread, me);
  const door = gate.ok || gate.reason === "signed-out";
  const reason =
    !gate.ok && (gate.reason === "twice-in-row" || gate.reason === "max-per-hand")
      ? gate.reason
      : null;
  const moreCount = Math.max(0, card.stitchCount - card.visibleStitches.length);
  const hasMore = moreCount > 0;
  const stitches = card.visibleStitches.map((stitch, index) => ({
    stitch: thread.stitches[index] as Thread["stitches"][number],
    index,
  }));

  return (
    <article data-testid="thread-card">
      <div className="flex items-start justify-between gap-4">
        <MetaLine thread={thread} now={now} me={me} readLanguages={readLanguages} linkTime={!titled} />
        <div className="flex shrink-0 items-center gap-1">
          {card.knottedAt !== null ? <ShareButton thread={thread} me={me} /> : null}
          <KeepToggle thread={thread} />
        </div>
      </div>

      <DailyLineMeta thread={thread} />

      {titled ? (
        <h2 className="mt-2 font-serif text-title text-ink">
          <Link
            href={`/t/${card.id}`}
            className="inline-flex items-center underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline pointer-coarse:-my-2 pointer-coarse:py-2"
          >
            {card.title}
          </Link>
        </h2>
      ) : null}

      <div className="mt-3">
        <DailyLineHead headText={thread.dailyLineHead} />
        <ThreadBody thread={thread} stitches={stitches} me={me} client={client} now={now} />
      </div>

      <Colophon thread={thread} variant="card" />

      {hasMore || door || reason ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          {hasMore ? (
            <Link
              href={`/t/${card.id}`}
              aria-label={`+ ${moreCount} more ${moreCount === 1 ? "stitch" : "stitches"} · read the whole thread`}
              className={`${quietLink} flex-wrap`}
            >
              <span className="whitespace-nowrap">{`+ ${moreCount} more ${moreCount === 1 ? "stitch" : "stitches"} `}</span>
              <span className="whitespace-nowrap">·</span>
              <span className="whitespace-nowrap"> read the whole thread</span>
            </Link>
          ) : null}
          {door ? (
            <Link
              href={{ pathname: `/t/${card.id}`, hash: "add" }}
              aria-label={`add a stitch to ${threadLabel(thread)}`}
              className={quietLink}
            >
              add a stitch
            </Link>
          ) : reason ? (
            <p className="font-mono text-ui text-ink-soft">{STITCH_BLOCK_COPY[reason]}</p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
