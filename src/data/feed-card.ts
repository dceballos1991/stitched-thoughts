// Feed/profile/search projection types (D-34, plan 04): the card
// shapes themselves live in domain/types (the purity rule keeps
// domain free of data imports) and are re-exported here beside the
// page/cursor types the client seam speaks in. Cards are assembled by
// `feedCardForThread` in domain/rules — the sim and plan 06's
// serialize step both call it, so slices never diverge.
import type { FeedCard, Notification, WriterProfile } from "@/domain/types";

export type { FeedCard, FeedCardStitch } from "@/domain/types";

/** Which feed a page comes from (the three timeline tabs). */
export type FeedKind = "open" | "knotted" | "following";

/** One page of feed cards; `nextCursor` is null at the end of the feed. */
export type FeedPage = { cards: FeedCard[]; nextCursor: string | null };

/** One page of a writer profile's cards; `profile` is null when the writer is not found. */
export type ProfilePage = { profile: WriterProfile | null; nextCursor: string | null };

/** One page of the bell history, walked by the poll cursor (plan 08). */
export type NotificationsPage = { notifications: Notification[]; nextCursor: string | null };
