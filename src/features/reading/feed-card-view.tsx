"use client";

// FeedCardView (plan 14b, R2): a feed/profile card rendered from plan
// 04's FeedCard projection through the same card UI the whole-thread
// ThreadView used — title, the bounded visible slice as the thread
// body, colophon, and the one footer row (ui1 card hierarchy).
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
import { useEffect, useMemo, useState } from "react";
import { canAddStitch } from "@/domain/rules";
import type { FeedCard, HandMark, Me, Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { ShareButton } from "@/features/share";
import { forkRailFromCard } from "./fork-rail";
import { ThreadBody } from "./thread-body";
import { openingWords, threadLangAttrs } from "./format";
import { CardFooter, CardTitle, Colophon, DailyLineHead, KeepRibbon, ribbonReservation } from "./thread-view";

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

  const ribbonReserve = ribbonReservation(thread, me, titled);

  /* Card hierarchy (ui1): title, then the body excerpt, then the one
     footer row (meta left, actions right), then the faint tags row.
     The keep ribbon (wave 2b) hangs from the article's top edge at
     the title line's right (the first line's, when untitled); the
     title reserves its right edge while signed in, and on untitled
     cards the first text block carries the ribbon's float spacer. */
  return (
    <article data-testid="thread-card" className="relative" {...threadLangAttrs(card)}>
      <KeepRibbon thread={thread} />
      {titled ? (
        <div className={me !== null ? "pr-12" : undefined}>
          <CardTitle threadId={card.id} title={card.title as string} />
        </div>
      ) : (
        /* Untitled cards carry a visually-hidden h2 (seo-c, Q10),
           mirroring CardThread and the full page's sr-only h1. */
        <h2 className="sr-only">{openingWords(thread)}</h2>
      )}

      <div className={titled ? "mt-3" : undefined}>
        <DailyLineHead headText={thread.dailyLineHead} ribbonReserve={ribbonReserve.head} />
        <ThreadBody
          thread={thread}
          stitches={stitches}
          me={me}
          client={client}
          now={now}
          forkRail={forkRailFromCard(card)}
          ribbonReserveFirst={ribbonReserve.body}
        />
      </div>

      <Colophon thread={thread} variant="card" />

      <CardFooter
        thread={thread}
        now={now}
        me={me}
        readLanguages={readLanguages}
        totalStitches={card.stitchCount}
        hasMore={hasMore}
        door={door}
        reason={reason}
        handCountOverride={card.handCount}
      >
        {card.knottedAt !== null ? <ShareButton thread={thread} me={me} withLabel /> : null}
      </CardFooter>
    </article>
  );
}
