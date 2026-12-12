"use client";

// The /w/<pen name> page: how a writer's named work rests in the timeline.
// Only named stitches count toward a profile (writerProfile guarantees
// anonymous work never appears); there are no follower counts, ever. The
// single public line under the pen name comes from the daily snapshot.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { useClient, useStitched } from "@/data/provider";
import { writerProfile } from "@/domain/rules";
import type { FeedCard } from "@/data/feed-card";
import type { PublicStats } from "@/domain/types";
import { Text } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { FollowButton } from "./index";

/**
 * One profile card (interim render until plan 14b rewires this surface
 * onto paged reads): the title heading when the thread has one, and
 * the card's visible stitches as plain serif lines.
 */
function ProfileCard({ card }: { card: FeedCard }): ReactNode {
  return (
    <article>
      {card.title !== null && card.title !== "" ? (
        <h2 className="font-serif text-title text-ink">
          <Link
            href={`/t/${card.id}`}
            className="inline-flex items-center underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
          >
            {card.title}
          </Link>
        </h2>
      ) : null}
      <div className="mt-3 flex flex-col gap-3">
        {card.visibleStitches.map((stitch) => (
          <p key={stitch.id} className="font-serif text-piece whitespace-pre-line text-ink">
            {stitch.text}
          </p>
        ))}
      </div>
    </article>
  );
}

/**
 * The one quiet public line (round 3, decision 6), from the frozen daily
 * snapshot only: "14 threads stitched · kept 31 times". A half at zero
 * stays home, and the line itself hides when both halves are zero (or no
 * snapshot exists). Never a live count: timing must not reveal anonymous
 * work added today.
 */
function publicStatsLine(stats: PublicStats | null): string | null {
  if (stats === null) {
    return null;
  }
  const parts: string[] = [];
  if (stats.threadsStitched > 0) {
    parts.push(
      `${stats.threadsStitched} ${stats.threadsStitched === 1 ? "thread" : "threads"} stitched`,
    );
  }
  if (stats.keptCount > 0) {
    parts.push(`kept ${stats.keptCount} ${stats.keptCount === 1 ? "time" : "times"}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function ProfilePage(props: { penName: string }): ReactNode {
  const state = useStitched((clientState) => clientState);
  const client = useClient();
  // The quiet line's numbers are fetched for this one profile only
  // (privacy F7) — never a bulk map of every writer in app state. The
  // fetched entry is keyed by pen name, so another writer's numbers
  // can never show under this profile while a fetch is in flight.
  const [fetched, setFetched] = useState<{ penName: string; stats: PublicStats | null } | null>(
    null,
  );
  useEffect(() => {
    if (client.getPublicStats === undefined) {
      return;
    }
    let cancelled = false;
    void client
      .getPublicStats(props.penName)
      .then((stats) => {
        if (!cancelled) setFetched({ penName: props.penName, stats });
      })
      .catch(() => {
        if (!cancelled) setFetched({ penName: props.penName, stats: null });
      });
    return () => {
      cancelled = true;
    };
  }, [client, props.penName]);
  const fetchedStats =
    fetched !== null && fetched.penName === props.penName ? fetched.stats : null;
  const profile = useMemo(() => {
    const base = writerProfile(state, props.penName);
    return base === null ? null : { ...base, publicStats: fetchedStats };
  }, [state, props.penName, fetchedStats]);

  // A missing writer: title the writer not-found page, then throw into
  // its boundary. The boundary's own metadata does not apply to a
  // client-side throw, so the title is set here first. This effect sits
  // with the other hooks, above the ready early return below.
  const missing = state.ready && profile === null;
  useEffect(() => {
    if (!missing) {
      return;
    }
    document.title = "this pen name isn't here · stitched thoughts";
    notFound();
  }, [missing]);

  // Before the client is ready the snapshot may be only the server snapshot:
  // render nothing rather than 404ing a writer created this session.
  if (!state.ready) {
    return null;
  }
  if (profile === null) {
    return null;
  }
  const statsLine = publicStatsLine(profile.publicStats);

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col items-start gap-4">
        <Text as="h1" variant="display">
          {profile.penName}
        </Text>
        {statsLine !== null && profile.publicStats !== null ? (
          <Text
            variant="meta"
            className="text-ink-faint"
            title={`as of ${profile.publicStats.asOf}`}
          >
            {statsLine}
          </Text>
        ) : null}
        {profile.handMark !== null ? (
          <HandMarkView mark={profile.handMark} penName={profile.penName} size="profile" />
        ) : null}
        {profile.isMe ? (
          <Text variant="meta">
            this is how others see your named work.{" "}
            <Link
              href="/me"
              className="underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
            >
              your page
            </Link>
          </Text>
        ) : null}
        <FollowButton penName={profile.penName} />
      </div>

      {profile.threads.length === 0 ? (
        <Text variant="meta" className="font-serif italic text-ink-soft">
          no named stitches yet.
        </Text>
      ) : (
        <div className="flex flex-col divide-y divide-rule">
          {profile.threads.map((card) => (
            <div key={card.id} className="py-10 first:pt-4 last:pb-2">
              <ProfileCard card={card} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
