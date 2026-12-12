# Simulator divergences (plan 04 contract freeze)

The sim implements the frozen `StitchedClient` contract in
`src/data/client.ts` over in-memory snapshot state. These behaviours
deliberately differ from the HTTP/server arm and must never leak into
HTTP shapes:

- Fake login: `signIn({penName})` is sim-only; `requestMagicLink` sends
  nothing and `claimPenName`/`checkPenNameAvailability` run without a
  session or Turnstile (a sim sign-in is already claimed).
- Sequential-looking behaviour aside, ids are random opaque strings;
  server ids are UUIDv4. Sim ids are a documented divergence only in
  that they are minted locally.
- Instant commits: publishes apply synchronously; there is no network,
  no 429/`offline` mapping (the sim never throws `rate-limited` or
  `offline`).
- Whole-corpus snapshot internally: `ClientState.threads` carries every
  thread; paged reads slice the same feed orderings. No thread carries
  an owner/`userId`/`writerId` field in any snapshot.
- Device-global drafts keyed per identity bucket (the HTTP arm keys by
  a hash of the session user id and wipes on identity change, plan 14a).
- `getMyStats` returns the live anonymous count; the HTTP arm returns
  null without recent auth (signed out is null in both arms).
- Availability/claim without session or Turnstile; invite
  blocked-inviter suppression is not modelled (the invitee's block list
  is not consulted).
- Steward-hidden threads/stitches do not exist in the sim (plan 10), so
  hidden-opening exclusion in paged reads is vacuous here.
- `signOutEverywhere` just signs out the one local session.
