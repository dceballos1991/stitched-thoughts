# 08 — Notifications and realtime: one quantised poll endpoint

Outcome: the bell and "your move" stay fresh through a single poll endpoint
(30 s → 60 s backoff, minute-quantised over **all** kinds and fields) over the
durable `notifications` table — no SSE, no hosted realtime in v1.

Decisions: D-06 (bell row fields), D-31 (`moderation` kind), D-37, D-38,
D-47 (residual disclosure).

## Depends on

02b (notifications table + dedupe uniques), 05 (fan-out rows written in-tx
with actor/lead/label/colour stamped — see §Exposes), 04 (`Notification`,
`YourMoveHead` types), 02a (`truncateToMinute` in `src/lib/time.ts`),
03 (transaction helper). **Wave 2b:** endpoint completes after 05's fan-out lands; parallel
with 07 once 02b lands.

## Owns (exact paths)

- `src/app/api/poll/route.ts` (only poll route; no `/api/notifications`, no `/api/your-move`)
- `src/lib/notifications/poll-service.ts` (bell + your-move + cursor in one query set, `pollOnce` helper)
- `src/lib/notifications/bell-payload.ts` (row → `BellRow`, derivation ports below)
- `src/lib/notifications/your-move.ts` (derivation from `read_markers` + thread heads)

Producer fan-out SQL lives in plan 05's transaction, calling 02b's
`fanout_stitch_notifications` (#4; `moderation` rows come from 02b's
`notify_writer_of_hide` #16, plan 10): `actor_pen_name` is derived from the
stitch row at fan-out (named stitch → its `display_pen_name`, else null) and
`stitch_lead`/`thread_label` are stamped by 05 in the same transaction using
the derivation ports below as the single source. You own the consumer
contract, the stored-column pass-through rules, and dedupe tests against its
rows. Bell derivation ports (E38) live in `bell-payload.ts` and mirror
`src/features/reading/format.ts` exactly: `stitchLead = quoteLead(text, 6)`,
`threadLabel = title ?? openingWords` (opening 6 words + `"..."` iff cut),
`colorSeq` = actor hand's first-appearance rank modulo 6 in the thread's
visible sequence (`threadColors` semantics). Parity-test the ports against
the feature helpers' known outputs (test-only import; server never imports
from `src/features/**`).

## Consumes / exposes

Consumes: `notifications` rows (`actor_pen_name`, `stitch_lead`,
`thread_label`, `color_seq` stamped at fan-out per D-06 — 05 via 02b #4,
`moderation` rows via 02b #16 with null actor/lead/colour), `read_markers`,
`threads` (heads), `stitches` (public columns only), `thread_blocks` (own
rows, lead re-validation), 02b `my_active_threads()` definer.

Exposes `GET /api/poll?cursor=<opaque>&limit=50`:

- Auth: session cookie only (5-min cache, D-21); signed-out → `401` with
  generic body. No query-string secret is accepted anywhere on this route.
  There is deliberately no rate-limit bucket for poll (plan 03's
  `RATE_LIMITS` has none): the 30–60 s client cadence plus the `limit`
  clamp below are the bounds (S19 asks for the clamp, not a bucket).
- `limit` clamp (S19): parsed integer, NaN → 50, clamped to `[1, 100]`.
- Response: `{cursor: string | null, notifications: BellRow[],
  yourMove: YourMoveHead[], unreadCount}` where
  `BellRow = {id, kind: "stitched"|"knotted"|"invited"|"moderation", threadId,
  actorPenName: string | null, stitchId: string | null,
  stitchLead: string | null, threadLabel: string, colorSeq: number | null,
  createdAt: string, read: boolean}` (`read` = `read_at IS NOT NULL`, 02a;
  14a maps `BellRow` → domain `Notification`; client bell state lives in the
  facade, E23). For `moderation` rows `actorPenName`, `stitchLead` and
  `colorSeq` are always null and no stitch is ever quoted (02a kind CHECK,
  02b #16).
- **Bucket quantisation — all kinds, all fields (E25/S10):** the visibility
  predicate `created_at < date_trunc('minute', now())` applies identically to
  `stitched`, `knotted`, `invited`, and `moderation` rows (stored
  `created_at` is already minute-truncated, R8). The same predicate gates
  your-move derivation and
  `unreadCount`: held rows contribute to neither, quoted leads included.
- **Cursor = last *delivered* row:** opaque `base64url({c: created_at ISO,
  i: id})` of the last row actually returned. Query: recipient = viewer AND
  bucket-visible AND `(created_at, id) < cursor` (tuple, desc) `LIMIT
  limit+1`; `nextCursor` present iff a further visible row exists beyond the
  page. Held rows are simply not yet visible — **no skip logic**: the cursor
  never advances past a held row, and when its bucket closes it enters the
  head of the next page naturally. The same cursor walks bell history beyond
  one page (`fetchNotificationsPage`, plan 04, pages this endpoint — there
  is no second notifications transport).
- `BellRow` pass-through/re-validation (rows stamped at fan-out — 05 via
  02b #4, `moderation` via 02b #16; poll never joins the restricted schema
  and never derives actors):
  - `actorPenName`: stored `actor_pen_name` — `stitched`: stitch author iff
    that stitch is named, else null; `invited`: inviter iff the inviter has
    ≥1 **named** stitch in the thread at fan-out time, else null → UI renders
    "someone invited you" (F12/P7); `knotted`/`moderation`: null. If a
    `stitched` row's stitch is now hidden, poll nulls `actorPenName` and
    `stitchLead` (§next).
  - `stitchLead`: stored `stitch_lead` (= `quoteLead(stitchText, 6)` at
    fan-out) for `stitched` rows; null for `knotted`/`invited`/`moderation`
    (for `moderation` rows no stitch is ever quoted, whatever `stitch_id`
    the row carries). Re-validated at poll: quote **only** the notice's own
    `stitchId` — if that stitch is
    hidden, deleted, or by a hand the viewer blocked in this thread,
    `stitchLead = null` (no quote). The latest-stitch fallback for
    unrecorded notices is forbidden (F16): 05 always records `stitchId`.
  - `threadLabel`: stored at fan-out (title ?? opening 6 words).
  - `colorSeq`: `stitched` → stored actor-hand colour; `invited`/`knotted`/
    `moderation` → null (E38). Type is `number | null` everywhere.
  - `createdAt`: stored minute-truncated value, re-run through
    `truncateToMinute` (02a) defensively at serialisation.
- `yourMove` (04 `YourMoveHead` exact fields): ≤3 open, non-hidden threads
  from `my_active_threads()` (definer inside the poll transaction under
  plan 03's `setWriterGuc(tx, sessionTokenHash)` — never an app-asserted
  writer id, never a
  direct restricted join) where a **bucket-closed, visible, not-mine** stitch
  exists after the viewer's read marker (domain `unseenStitches` semantics:
  blocked hands' stitches never count, own stitches never count). Head per
  thread = newest such stitch by `seq`: `{threadId, stitchId: head.id,
  actorPenName: head is named ? head.display_pen_name : null, stitchLead:
  quoteLead(head.text, 6).text, threadLabel, colorSeq: head hand's
  first-appearance colour, createdAt: head.created_at}` (minute). Sorted by
  head `createdAt` desc, ≤3. A current-minute head stitch is held: the head
  falls back to the newest bucket-closed unseen stitch, or the thread drops
  out (S10).
- `unreadCount`: `COUNT(*)` over **visible** (bucket-closed) unread rows for
  the recipient only — held rows excluded, so the count can never move inside
  the publish minute.
- Headers: `Cache-Control: private, no-cache, no-store` + `Vary: Cookie`
  (mandatory, D-38/S18 — never shared-cacheable, never stored).

Client poller/backoff/sound-baseline wiring is 14a's; you ship the endpoint
plus typed `pollOnce(cursor: string | null, limit = 50): Promise<PollResponse>`
in `poll-service.ts` (same-origin fetch; non-2xx throws so 14a backs
off, never retries hot). 14a wipes poll/facade caches and drafts on sign-out/identity switch
(S17/F22 — consumer duty, stated here so the endpoint contract is complete).

## Steps

1. Poll service queries: bell keyset page over the cursor tuple, `limit`
   clamp, visible-only unread count.
2. Bucket predicate on all kinds + cursor-never-past-held semantics.
3. `bell-payload.ts`: derivation ports + hidden/blocked re-validation nulling.
4. `your-move.ts`: definer transaction, unseen-visible head derivation.
5. Route handler: session auth, `401` shape, headers;
   `pollOnce` helper. `markNotificationsRead` remains plan 05's action (you
   only consume `read_at`).

## Test plan

- Unit: cursor round-trip/tamper (tamper → first page), limit clamp table
  (default 50; `500`→100, `1`→1, `0`→1, `abc`→50), derivation-port parity
  cases vs `format.ts` outputs
  (`quoteLead` cut/ellipsis, `threadLabel` opening fallback, colour
  first-appearance), bell payload recursive scan (no `userId`/`writerId`/
  `authorId`/`handId` keys).
- Integration (local Postgres, clock injected): bucket boundary **per kind**
  — `stitched`, `knotted`, `invited`, and `moderation` rows stamped in minute
  10:00 are all held while now is 10:00:30 and all delivered at 10:01:00
  (E25/S10); a `moderation` row passes through with `actorPenName`,
  `stitchLead` and `colorSeq` all null and no stitch quoted;
  cursor never skips a held row (delivered set across two polls is monotonic,
  held row arrives head-of-next-page after its bucket closes);
  `unreadCount` excludes held rows and includes them after the bucket;
  your-move head in current minute held (falls back to previous unseen
  bucket-closed stitch or thread absent), anonymous head →
  `actorPenName: null` with quoted `stitchLead`; fan-out rows from a 05-style
  tx → poll returns each once (dedupe uniques: double fan-out inserts one
  row per kind); invited row with stamped `actor_pen_name: null` (inviter
  anonymous-only in thread) passes through null (05 owns stamping, 08 owns
  pass-through — F12); `stitched` row whose stitch was hidden or viewer-
  blocked → `stitchLead: null` and `actorPenName: null`, never a fallback
  quote (F16); `colorSeq` null for invited/knotted, number for stitched;
  your-move matches domain `unseenStitches` on fixture; bell history pages
  through the cursor without repeats; signed-out 401; `Cache-Control` +
  `Vary` headers asserted exactly.
- Playwright: none here (14a bell flows).

## Acceptance criteria

- Integration green; quantisation tests prove a fresh stitch — and its
  knotted/invited/moderation rows, your-move head, and unread increment — invisible to
  poll for the remainder of its minute (D-38/E25/S10); no second
  poll/notification route exists (`grep` route tree); `npm run check` green.

## Out of scope

SSE/hosted realtime (deferred, D-38), email digest (none, D-41), sound
playback + poll loop/backoff wiring (14a/15), fan-out writing and actor/lead
stamping (05), `markNotificationsRead` (05).
