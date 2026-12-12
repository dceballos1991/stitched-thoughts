// Owned by the "people" work package: profiles and follows.

/** A pen name rendered as a quiet link to its profile (/w/<pen name>). Never use for anonymous stitches. */
export function PenNameLink(props: { penName: string; className?: string }): React.ReactNode {
  return props.penName;
}

/** Follow / following toggle for a pen name (hidden when signed out or it's me). */
export function FollowButton(_props: { penName: string }): React.ReactNode {
  return null;
}
