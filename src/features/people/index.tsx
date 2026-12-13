"use client";

// People: pen-name links and the follow toggle. A pen name is only ever
// linked when a stitch was signed named; anonymous hands stay unlinked.
import type { ReactNode } from "react";
import Link from "next/link";
import { useClient, useStitched } from "@/data/provider";
import { Glyph, cx, Toggle, useSoundOptional, useToast } from "@/ui";
import { errorToastCopy } from "@/features/reading/format";

/**
 * A pen name rendered as a quiet link to its profile (/w/<pen name>).
 * `text-thread` resolves through the thread-colour token: inside a
 * `data-thread` subtree it takes that hand's dye, and elsewhere it falls
 * back to ink (see --color-thread in tokens.css). Never use for anonymous stitches.
 */
export function PenNameLink(props: { penName: string; className?: string }): ReactNode {
  return (
    <Link
      href={`/w/${encodeURIComponent(props.penName)}`}
      className={cx(
        "tx-action text-thread decoration-rule-strong underline-offset-4 transition-colors duration-quick ease-ink focus-visible:underline",
        props.className,
      )}
    >
      {props.penName}
    </Link>
  );
}

/** Follow / following toggle for a pen name (hidden when signed out or it's me). */
export function FollowButton(props: { penName: string }): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);

  if (me === null || me.penName === props.penName) {
    return null;
  }
  const following = me.following.includes(props.penName);

  return (
    <Toggle
      sound={false}
      className="-ml-3 px-3 data-pressed:border-transparent data-pressed:bg-transparent data-pressed:text-ink data-pressed:hover:text-ink"
      pressed={following}
      onPressedChange={async (next) => {
        try {
          await client.toggleFollow(props.penName);
          sound?.play(next ? "follow.on" : "follow.off");
        } catch (error) {
          toast(errorToastCopy(error));
        }
      }}
    >
      <Glyph name={following ? "check" : "plus"} />
      {following ? "following" : "follow"}
    </Toggle>
  );
}
