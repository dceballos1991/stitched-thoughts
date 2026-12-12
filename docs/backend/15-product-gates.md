# 15 — Product gates: write-first, sound OFF + offer, per-script meters

Outcome: marketing Gates H, S, and G's UX half — a signed-out visitor writes a
full stitch before any pen-name ask, the desk starts silent and offers sound
once, and composers meter Japanese/Chinese text in characters (300/day,
120/stitch) from shared config.

Decisions: D-15, D-17, D-18, D-19, D-43 (labelled demo surface only).

## Depends on

04 (contract incl. `Me.claimed` required, `Me.spoolByUnit`, `script-limits`,
counting, `SignInGateContextValue` type per E24). **Wave 3** (parallel
with 10; may start in wave 2a against the frozen 04 type): 14a's
`@/data/provider` value + `useSignInGate` hook (wave 4a) is an
interface-only dependency — the type is frozen in 04, unit tests run over
a fake `SignInGateContextValue`, and the real provider is consumed at
14b mount time. 14b imports/mounts your components (14b depends on you
for integration, no cycle). The
acceptance Playwright run happens after 14b mounts the gates.

## Owns (exact paths — new files plus the sound provider only)

- `src/features/gates/write-first.tsx` (`WriteFirstGate` wrapper + `useTrialPublish` hook)
- `src/features/gates/sound-offer.tsx` (`SoundOffer` one-time prompt)
- `src/features/gates/script-meter.tsx` (`ScriptMeter` live count/limit display)
- `src/features/gates/gates.test.tsx`
- `src/ui/sound/provider.tsx`, `src/ui/sound/sound-toggle.tsx`,
  `src/ui/sound/provider.test.tsx` (default flip + offer state only; engine/
  recipes/music untouched)
- `e2e/15-gates/write-first.spec.ts` (Playwright config skeleton is
  plan 01's per E27 handoff; this plan adds only this spec file)

Nothing else. In particular: composers (`src/features/compose/**`) are
14b's — you export components/hook, 14b mounts them; the auth dialog
(`src/features/me/sign-in-dialog.tsx`) and the `SignInGateContextValue`
provider (`src/data/provider.tsx`) are 14b's/14a's — you consume
`useSignInGate()` only, never register an opener. Sound engine files
beyond the three above are frozen for this plan.

## Consumes / exposes

Consumes: 04 `StitchedClient` methods (`requestMagicLink`, `claimPenName`
incl. `ageAttestation`, `saveDraft` — contract only, server impls are 03/05);
04 `countForText`/`unitForText`/`LIMITS` and `Me.spoolByUnit`; 14a
`useSignInGate()` (`@/data/provider`, E24); existing draft types.

Exposes:

- `<WriteFirstGate onPublishReady>` wrapping a composer's publish button
  (14b mounts it in both composers with its held publish closure). Exact
  seam (E24): the gate calls
  `const { requestSignIn } = useSignInGate()` and
  `await requestSignIn(): Promise<"claimed" | "abandoned">` — no prop
  callback, no invented trigger API. When `me === null || !me.claimed`,
  publish instead (1) saves the trial via `saveDraft` **with the held
  closure's `clientMutationId`** (minted by the 14a client factory, reused
  on resume so 05 replay is idempotent), (2) renders only the interrupt
  copy "name it when you publish." and awaits `requestSignIn()` — email/
  claim step titles and bodies are 14b's dialog states, this component
  owns no dialog UI, (3) `"claimed"` → `draftStore.transferSignedOutDraft`
  then invokes `onPublishReady(held)` once; `"abandoned"` → closes
  silently, draft rests in the signed-out partition. Trial-publish
  Turnstile is verified at claim time only (E26 handoff to 03/D-23); the
  gate never re-verifies at resume. Signed-out reading/composing/
  read-back never prompt (D-17).
- `<SoundOffer onAccept onDismiss>` + `useSoundOffer()`: renders once
  when the per-account sound key (below) is unset **and** the writer has
  published **ever** — `me !== null && me.keptDates.length > 0` (any date,
  E45; not "today"). Copy exactly "the desk has sounds. turn them on?"
  with quiet "not now". Dismiss persists `off` under the account key so
  it never re-offers to that account; accept enters `sounds` mode.
- Sound default + per-account keys (S17): storage key is
  `` `st-sound:${accountHash}` `` (`accountHash = SHA-256(me.id)` hex,
  `"signed-out"` when signed out; values `off|sounds|sounds+music`).
  Unset ⇒ mode `off`, **no `AudioContext` constructed** (assert via
  fake-audio util). The provider subscribes to `me.id` (14a wipe signal):
  on identity change it re-reads the new account's key and resets
  in-memory mode — one writer's sound/offer state never shows to the
  next account on a shared device. Existing cycle
  off→sounds→sounds+music unchanged once set. Update
  `provider.test.tsx` default test (currently asserts sounds-on default
  — superseded by D-18; say so in report).
- `<ScriptMeter text>` (`{ text: string }` only): derives unit via
  `unitForText(text)` and count via `countForText(text)` (04) internally;
  remaining today = `LIMITS[unit].spool - (me.spoolByUnit[unit] ?? 0)`
  (E7 — word and char pools are independent; never `wordsUsedToday` for a
  char stitch). Mono quiet counter, `text-danger` only over the stitch
  limit, copy per unit ("87 words left today" / characters counted the
  same way from config — never hardcode 300/120 in JSX, import `LIMITS`).

## Steps

1. Sound provider default flip + per-account keys + identity-change reset
   + tests (fake-audio: no context on fresh mount; account switch resets).
2. `ScriptMeter` + unit tests over `countForText` fixtures (EN words, JA
   chars) against `spoolByUnit` pools.
3. `SoundOffer` + `useSoundOffer` (ever-published trigger, once-only
   per-account persistence semantics).
4. `WriteFirstGate` + `useTrialPublish` (hold/resume/abandon over
   `useSignInGate().requestSignIn()`) with gate-copy string; kit mounting
   instructions comment for 14b (exact props: `onPublishReady` closure).
5. `e2e/15-gates/write-first.spec.ts` (demo/sim wiring pre-14b; prod
   acceptance run is 14b's post-mount gate).

## Test plan

- Unit/component: fresh-storage provider silent; offer appears after
  ever-published state incl. an old `keptDates` entry (publish yesterday,
  return today — E45), never twice per account (persisted `off` under the
  account key); account switch resets mode/offer (S17); meter EN/JA counts
  incl. 120-boundary and independent pools (word pool exhausted, char pool
  still shows remaining); trial publish holds when signed out over a fake
  `SignInGateContextValue` — resumes publishing once on `"claimed"` with the
  same `clientMutationId`, draft rests in signed-out partition on
  `"abandoned"`, no opener registered resolves `"abandoned"`.
- Playwright (`e2e/15-gates/write-first.spec.ts`, discovered by 01's
  config per E27 — no skip hedge): demo/sim wiring run pre-14b; the
  **acceptance run** is after 14b mounts: signed-out 390 px write stitch →
  publish → auth interrupt → claim → stitch lands, pen name chosen only
  at publish; fresh profile silent until offer; JA stitch meter on phone
  width.

## Acceptance criteria

- Component suites green; `grep` for `300`/`120` literals in your files finds
  only test fixtures (config imported); no `AudioContext` constructed on fresh
  mount (test evidence); gate compiles against 04's `SignInGateContextValue`
  type with no local redefinition; per-account sound-key isolation test
  green.

## Out of scope

Composer integration (14b), auth dialog + opener registration (14b),
gate context provider (14a), auth server flow (03), spool enforcement
(05), `docs/SOUND.md` rewrite (note as docs follow-up for founder; do not
edit — `docs/` is not owned here), phone knot-lift in feed (Gate F —
existing component, verify-only in 14b).
