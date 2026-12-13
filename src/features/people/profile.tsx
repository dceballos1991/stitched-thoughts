"use client";

// The /w/<pen name> page: how a writer's named work rests in the timeline.
// Only named stitches count toward a profile (writerProfile guarantees
// anonymous work never appears); there are no follower counts, ever. The
// single public line under the pen name comes from the daily snapshot.
// Plan 14b: the page runs on the paged profile hook (FeedCard cards),
// never on the whole-corpus snapshot; an anonymous-only writer reads
// exactly like a nonexistent pen name (the same not-found boundary).
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { useClient, useProfilePage, useStitched } from "@/data/provider";
import type { PublicStats, WriterProfile } from "@/domain/types";
import { Button, Text } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { FeedCardView } from "@/features/reading/feed-card-view";
import { FollowButton } from "./index";
import { WriterShell } from "@/features/reading/shells";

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

export function ProfilePage(props: {
  penName: string;
  /**
   * Http-mode server seed (SEO-A, P0-1): the signed-out first
   * profile page, so crawlers see the named work in the initial
   * HTML. While the paged hook loads, the seed renders; once the
   * hook is ready its per-viewer page replaces it. Absent in
   * simulator/preview modes.
   */
  initialProfile?: WriterProfile;
}): ReactNode {
  const client = useClient();
  const { status, profile: hookProfile, nextCursor, loadMore } = useProfilePage(props.penName);
  const profile =
    hookProfile ??
    (status !== "ready" ? (props.initialProfile ?? null) : null);
  // The quiet line's numbers are fetched for this one profile only
  // (privacy F7) when the paged profile carried none — never a bulk
  // map of every writer in app state. The fetched entry is keyed by
  // pen name, so another writer's numbers can never show here while
  // a fetch is in flight.
  const [fetched, setFetched] = useState<{ penName: string; stats: PublicStats | null } | null>(
    null,
  );
  useEffect(() => {
    if (client.getPublicStats === undefined || profile?.publicStats != null) {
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
  }, [client, props.penName, profile?.publicStats]);
  const fetchedStats =
    fetched !== null && fetched.penName === props.penName ? fetched.stats : null;
  const publicStats = profile?.publicStats ?? fetchedStats;

  // Title for the unseeded client path (simulator/preview): seeded
  // profiles already carry their server title (SEO-A).
  useEffect(() => {
    if (props.initialProfile !== undefined || status !== "ready" || profile === null) {
      return;
    }
    document.title = `${profile.penName} · stitched thoughts`;
  }, [props.initialProfile, status, profile]);

  // A missing writer (including anonymous-only, which must read
  // identical): title the writer not-found page, then throw into its
  // boundary. The boundary's own metadata does not apply to a
  // client-side throw, so the title is set here first.
  //
  // UXME-01: the paged hook's first "ready + null" can come from the
  // pre-hydration http shell while the simulator chunk is still
  // loading, and notFound() is irreversible. A null profile is only
  // confirmed missing when a fetch through the current client, after
  // the provider is ready, also returns null.
  const ready = useStitched((state) => state.ready);
  const me = useStitched((state) => state.me);
  const [confirmedFor, setConfirmedFor] = useState<{
    client: ReturnType<typeof useClient>;
    penName: string;
  } | null>(null);
  useEffect(() => {
    if (!ready || status !== "ready" || profile !== null) {
      return;
    }
    let cancelled = false;
    void client
      .fetchProfilePage(props.penName)
      .then((page) => {
        if (!cancelled && page.profile === null) {
          setConfirmedFor({ client, penName: props.penName });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, props.penName, ready, status, profile]);
  const missing =
    confirmedFor !== null &&
    confirmedFor.client === client &&
    confirmedFor.penName === props.penName;
  useEffect(() => {
    if (!missing) {
      return;
    }
    document.title = "this pen name isn't here · stitched thoughts";
    notFound();
  }, [missing]);

  if (status === "loading" && profile === null) {
    return <WriterShell />;
  }
  if (status === "error" && profile === null) {
    return <Text variant="meta">something went wrong. try again in a moment.</Text>;
  }
  if (profile === null) {
    return <WriterShell />;
  }
  const statsLine = publicStatsLine(publicStats);

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col items-start gap-4">
        <Text as="h1" variant="display">
          {profile.penName}
        </Text>
        {profile.profileNote ? (
          <Text
            variant="piece"
            className="max-w-md whitespace-pre-line italic text-ink-soft"
          >
            {profile.profileNote}
          </Text>
        ) : null}
        {statsLine !== null && publicStats !== null ? (
          <Text variant="meta" className="text-ink-faint" title={`as of ${publicStats.asOf}`}>
            {statsLine}
          </Text>
        ) : null}
        {/* UXME-19: the mark sits capped at profile size beside the
            follow action on one baseline row, quieter than the stats. */}
        {profile.handMark !== null || (me !== null && !profile.isMe) ? (
          <div className="flex flex-wrap items-center gap-4">
            {profile.handMark !== null ? (
              <HandMarkView mark={profile.handMark} penName={profile.penName} size="profile" />
            ) : null}
            {profile.isMe ? null : <FollowButton penName={profile.penName} />}
          </div>
        ) : null}
        {profile.isMe ? (
          <Text variant="meta">
            this is your named work.{" "}
            <Link
              href="/me"
              className="whitespace-nowrap underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
            >
              your page
            </Link>
            {profile.handMark === null ? (
              <>
                {" · "}
                <Link
                  href="/me"
                  className="whitespace-nowrap underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
                >
                  make your hand mark
                </Link>
              </>
            ) : null}
          </Text>
        ) : null}
      </div>

      {profile.threads.length === 0 ? (
        <Text variant="meta" className="font-serif italic text-ink-soft">
          no named stitches yet.
        </Text>
      ) : (
        <div className="flex flex-col divide-y divide-rule">
          {profile.threads.map((card) => (
            <div key={card.id} className="py-10 first:pt-0 last:pb-2">
              <FeedCardView card={card} />
            </div>
          ))}
          {nextCursor !== null ? (
            <div className="flex justify-center py-6">
              <Button type="button" variant="secondary" onClick={() => void loadMore()}>
                more.
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
