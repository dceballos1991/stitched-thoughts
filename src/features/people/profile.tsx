"use client";

// The /w/<pen name> page: how a writer's named work rests in the timeline.
// Only named stitches count toward a profile (writerProfile guarantees
// anonymous work never appears); there are no follower counts, ever.
import { useEffect, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { useStitched } from "@/data/provider";
import { writerProfile } from "@/domain/rules";
import { Text } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { ThreadView } from "@/features/reading";
import { FollowButton } from "./index";

function countsLine(namedStitches: number, threads: number): string {
  const stitchWord = namedStitches === 1 ? "stitch" : "stitches";
  const threadWord = threads === 1 ? "thread" : "threads";
  return `${namedStitches} named ${stitchWord} · ${threads} ${threadWord}`;
}

export function ProfilePage(props: { penName: string }): ReactNode {
  const state = useStitched((clientState) => clientState);
  const profile = useMemo(
    () => writerProfile(state, props.penName),
    [state, props.penName],
  );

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

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col items-start gap-4">
        <Text as="h1" variant="display">
          {profile.penName}
        </Text>
        <Text variant="meta" className="text-ink-faint">
          {countsLine(profile.namedStitchCount, profile.threads.length)}
        </Text>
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
          {profile.threads.map((thread) => (
            <div key={thread.id} className="py-10 first:pt-4 last:pb-2">
              <ThreadView thread={thread} variant="card" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
