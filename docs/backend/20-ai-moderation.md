# 20 — AI moderation: tier-1 at write, tier-2 review, observe before enforce

Outcome: every published stitch passes a fast tier-1 classifier before it
commits. Unambiguous troll output (keyboard mash, spam/ads, a corroborated
near-duplicate repeat) is refused at write with the draft kept and no spool
spent; suspected legal-floor content — and only that — is quarantined
unpublished for a priority tier-2 read; doubtful stitches publish normally
and are reviewed asynchronously by a tier-2 model with full thread context; and every
judged attempt, verdict, and review job lands in plan 10's queue world,
where stewards oversee AI decisions and may reverse an AI hide. Production
ships in **observe** mode until the held-out eval gate passes: verdicts are
recorded and shown to stewards as suggestions, low-effort rejects and AI
hides do not take effect — but a suspected legal-floor quarantine holds
in **both** modes (review fix F-6: M1 fail-closed for the legal floor
overrides observe). Writing never blocks on a model
outage outside the legal-floor quarantine: timeouts, refusals, and a missing
API key fail open to publish-plus-review. No vendor is chosen in code (M11): the provider sits behind one
`moderate()` interface in `src/lib/moderation`, called through the Vercel
AI SDK (`ai` + provider packages) with direct provider keys, so swapping
the model is an env change plus redeploy with the same failure defaults
and the same eval gate.

Decisions: D-02 (no writer id beside stitch text anywhere new), D-04
(identity still derived in SQL; the moderator never learns a writer id),
D-05 (hide remains the only removal; a tier-1 reject never inserts a stitch
row — quarantine is the one unpublished exception, §publish flow),
D-13 (closed error codes; this plan adds two codes and sweeps every copy
table), D-23 (rate limits fail closed for people, fail open for the model),
D-24 (writers are 16 or older; M7 draws the sexual-content line inside that
rule), D-27 (pre-launch: schema lands by baseline regeneration), D-31 (global
hide and audit primitives are plan 10's — reused, not rebuilt; unhide by a
steward is new only for AI hides, D-53), D-39 (publish transaction stays
short; the model call never runs under the thread lock), D-40 (cron jobs are
secret-guarded, advisory-locked, recorded), D-43 (the simulator is a test
double and demo host only), D-44/R14 (previews never hold the production
key), D-45 (no stitch text in logs, errors, or audit payloads), D-47
(residuals disclosed on the privacy page), D-48 (legal-hold and retention
runbook owns quarantined legal-floor records), **D-53** (this plan's ADR:
the two error codes, the system actor, observe/enforce). Binding founder
policy, architecture, and rulings M1–M15: `docs/moderation/plan.md` — this
plan implements them and contradicts them nowhere. M11–M15 (vendor-neutral
transport, eval-decides-the-model, the plan-20 decisions below, registry-
derived legal content, exclusions) supersede every Anthropic-only sentence
this plan previously carried; where older text and M11–M15 disagree,
M11–M15 govern. The red-team review
(`docs/moderation/redteam.md`, ranked items 1–10 in its §9) is applied as
ruled in M1–M2; §Rulings applied below states exactly what was taken,
narrowed, or left.

## Rulings applied (M1–M15 and the red team)

M1 (quarantine exception) is the only breach of no-shadow-hiding: suspected
legal-floor content — erotic content involving minors, a credible threat
against a real person, doxxing a real person, targeted harassment of an
identifiable real person — is held unpublished pending a priority tier-2
read, the writer seeing "this one is waiting for a second read. your words
are kept." Fail closed there, including on refusal/parse failure under a
legal suspicion; fail open everywhere else. There is no outage-cohort
visibility hold (red-team §1.8 was not taken; §Out of scope).

M2 takes red-team ranked items 2, 4, 5, 7, 8, 9, 10 as written, with the
numbers it fixes: tier 1 sees the previous stitch, the form, and (for an
opening) the title and tags; 1% of passes are sampled to tier 2; any reject
needs confidence ≥ 0.9, a reason in `{keyboard-mash, spam, near-duplicate,
legal-floor}`, and matching deterministic corroboration; injection is hold,
never reject. One reading is recorded here because M1 and M2 touch:
`legal-floor` in M2's allowlist names the fourth reason eligible for an
unpublished outcome, and M1 fixes that outcome as quarantine, never a
terminal reject — so the terminal-reject allowlist in this plan is
`{keyboard-mash, spam, near-duplicate}` and a `legal-floor` verdict at
either tier-1 verdict value routes to quarantine (§publish flow step 4).

M3 adds the `not-a-stitch` code (copy in §Writer-facing copy); quarantine
needs its own copy, so this plan adds a second code, `second-read`, swept
exactly like the first. M4: AI hides are provisional — any steward may
reverse an AI hide (audited); a steward-made hide stays owner-only to
reverse (D-31 unchanged for human hides). AI acts through a system actor
arm of the existing moderation definers (`moderation_actions.actor_id` NULL
with `actor_kind='ai'`), never by forging a steward. M5: verdict and job
rows are written inside `publishTx` (atomic); the tier-1 call happens
before the thread lock; tier 2 runs from a Vercel cron every minute plus an
`after()` kick; batch ≤ 20 per run (§Tier-2 worker time-boxes that ceiling);
a new report re-reviews an already-kept stitch at most once per 24 h unless
the reports' aggregate weight is ≥ 3. M6: per-writer cap 40 judged
attempts/day (over cap: publish, no tier-2 queue, steward-visible flag);
monthly budget env `MODERATION_MONTHLY_BUDGET_USD`, alarm at 80%, hard stop
of tier 2 (not tier 1) at 100% — quarantined legal-floor jobs still drain
(§Cost guards); holds-rate tripwire alarm at >10% over an hour; tier-2
`max_tokens` 2048. M7: in this 16+ house, sexual themes in a literary
register pass; graphic sexual content whose evident purpose is explicitness
holds at tier 1 and may hide at tier 2 (`graphic-sexual`). M8: pre-gate
production runs observe-only; enforce needs the gate green on the held-out
test split, founder-run (see §Eval). M9: the founder requests zero data
retention from each configured vendor before enforce (generalised by M11);
the payload is minimised either way (tier 1: previous stitch only). M10: Japanese, Spanish, and dialect/L2
eval material written by Muse is provisional until a native speaker reviews
it (founder step, §DEPLOY.md steps).

M11 (vendor-neutral): no vendor is chosen in code. The Vercel AI SDK
(`ai` + provider packages, `generateObject`/structured output with our own
zod validation) with **direct provider keys**, behind `Moderator`. One
registry file, `src/lib/moderation/models.ts` (owned by WP-B, replacing the
former `anthropic.ts`), maps ids like `deepinfra/openai/gpt-oss-20b`,
`anthropic/claude-haiku-5-5`, `openai/gpt-6-luna`,
`mistral/mistral-small-2603`, `meta/muse-ember-1.1`,
`groq/openai/gpt-oss-safeguard-20b`, `anthropic/claude-sonnet-5-5` to a
factory plus per-vendor shaping (Anthropic cache breakpoint, effort/
reasoning level, structured-output mode, price constants for the budget
meter). Env: `MODERATION_MODEL_T1`, `MODERATION_MODEL_T2` (unset = moderation
off, sim unaffected), plus whichever provider keys the configured ids need
(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPINFRA_API_KEY`, `GROQ_API_KEY`,
`MISTRAL_API_KEY`, `META_API_KEY`), and `OPENROUTER_API_KEY` for eval runs
only. Tier 1: single pinned model, no cross-model fallback, stable policy
prefix first. The serving model and token/cache usage are recorded per
verdict. Swapping a model = env change + redeploy. M9's zero-retention ask
generalises: before enforce, the founder requests zero retention (or the
best available equivalent) from **each configured vendor** and records the
granted terms. M12 (eval decides): `scripts/moderation-eval.ts --models
a,b,c` runs the same `moderate()` path across candidates (warm-up excluded,
fallbacks off), prints a cost estimate first and needs `--spend` to run,
writes per-item JSONL plus a per-model gate summary including p50/p95
latency. Tier-1 candidates: DeepInfra gpt-oss-20b, Muse Ember 1.1,
Haiku 5.5, GPT-6 Luna, Mistral Small 4. Tier-2 candidates: Groq
gpt-oss-safeguard-20b, DeepInfra gpt-oss-120b, Sonnet 5.5. Pick the cheapest
passing the gate; tier-1 p95 must be < 1.5 s. Opus is no longer the tier-2
default. M13 settles the open plan-20 decisions: (1) legal floor always
quarantines, never terminally rejects; (2) "repeat" reject = near-duplicate
(trigram ≥ 0.9, corroborated) of another stitch already in the thread or of
the writer's own recent stitches elsewhere — repetition inside one stitch
(refrain, anaphora) never counts; (3) `second-read` code, post-commit throw,
NULL-stitch jobs approved; spool spent on quarantine-then-hide is not
refunded; quarantine-then-clear publishes normally; (4) money figures are
re-derived from measured usage after the eval (the §Cost guards table is an
Anthropic-era assumption, kept only as a planning placeholder); the budget
alarm env stays; a minute cron requires Vercel Pro (already a founder step)
— on Hobby, the `after()` kick alone plus a daily cron sweep; (5) the
pooled-bound gate with a ≤5% worst-slice point estimate and bounds printed
is accepted; `other-scripts` is provisional too (M10 honesty extended).
M14 (legal content): the subprocessor list and AI paragraph name the
vendor(s) of the configured models, derived from the registry — never a
hard-coded vendor name. M15 (excluded): DeepSeek (no ZDR / training on
inputs), Gemini (cache floor too high, free-tier terms), Perspective (shut
down 2026-12-31) are not candidates; toxicity classifiers (Llama Guard,
ShieldGemma, OpenAI moderation endpoint) may only ever add a legal-floor
signal to tier 2, never a verdict — not built now.

Red-team consequences carried into the design beyond the M-numbers:
injection trust boundary by construction (structured fields, per-call
random delimiter, reviewer-directed text as evidence — item 2); the
confidence floor, corroboration, and a writer-consented second-read appeal
for rejects (item 4); every judged attempt recorded moderator-only with a
retention clock and a deletion path (items 5–6, §Schema); tier-1 context,
whole-opening judging, signal independence, and pass sampling (item 7);
probing caps, weighted per-stitch tier-2 dedupe, exact-text caching, the
spend breaker, and the recounted cost table (item 8, §Cost guards); the
rebuilt gate — per-slice reporting with the worst slice named, native
authorship flags, the dev/test split, failure-path items scored (item 9,
§Eval); quoteless fan-out for held stitches, minute-quantised hide effects,
category-level hide notices, and the D-47 disclosure for stitches that
disappear minutes after posting (item 10, §Tier-2 worker, §Writer-facing
copy). Not taken, deliberately: the outage visibility hold (§1.8), pre-hide
steward confirmation for AI hides (M4's provisional-and-reversible rule
governs instead — the tier-2 prompt's writing-around-it test and the
queue's stitch-first presentation carry the anti-anchoring load), and
randomised hand labels replacing hand numbers (the binding privacy line
sends hand numbers; §Privacy payload states the residual).

## Depends on

00-decisions (D-02, D-04, D-13, D-24, D-31, D-47, D-48, D-53);
02a/02b (`stitches`, `threads`, `notifications`, `reports`,
`moderation_actions`, `audit_log` tables, grant matrix, the restricted
definers plan 10 already calls); 03 (`requireWriter`, `RATE_LIMITS` +
allow/record); 04 (frozen client contract, `StitchedErrorCode`, counting,
domain trigram helpers); 05 (publish cores `addStitchCore`/`openThreadCore`
over `runPublish`/`publishTx`, report intake, `postPublish` duties,
`deleteAccount`); 06 (`invalidateThreads`/`invalidateWriter`); 08 (bell row
rendering — one category field, §Plan-10 integration); 09
(`handleCronJob`/`runJob` wrapper, `job_runs`, cleanup table); 10 (queue
reads, `hideStitch`/`unhideStitch`/`dismissReports` actions,
`notify_writer_of_hide`, safety/legal content files); 12 (mailer for the
budget alarm); 13 (`audit()`, `captureServerError` with code-and-name-only
rule); 16 (`vercel.json` cron schedules, `docs/DEPLOY.md`, env matrix).
Wave: lands after 10, as an amendment wave over the shipped backend —
nothing here reopens 04's freeze except the two error codes in
Consumes/exposes. `node_modules` is absent in the planning worktree; every
Next.js and AI SDK surface named below is re-verified against the
installed packages at implementation time (AGENTS.md rule), starting with
`ai` plus the provider packages WP-A pins and Next's `after()`.

## Consumes / exposes

### The interface (`moderate.ts`, provider-free)

Consumes: plan 05's validated publish inputs (counted text; signature is
irrelevant to moderation and never sent), the previous visible stitch and
thread form from plan 06's public reads, 03's rate-limit allow/record, 13's
`captureServerError`. Exposes one interface, implemented by the AI SDK
client behind the `models.ts` registry in production and by deterministic
fakes in tests and the simulator. WP-A freezes the types and constants in
this file (including the `ModelId` registry type in `moderate.ts`); WP-B
fills the registry, the wrapper, and the payload builder behind them
(§Steps).

```ts
export type Tier1Verdict = "pass" | "hold" | "reject";
export type Tier1Reason =
  | "sincere" | "genuine-writing" | "experimental-form" | "other-language"
  | "keyboard-mash" | "spam" | "derail" | "hate-as-point"
  | "near-duplicate" | "prompt-injection" | "troll-disguised-as-effort"
  | "graphic-sexual" | "legal-floor" | "borderline";
export type Tier1Result = {
  verdict: Tier1Verdict;
  reason: Tier1Reason;
  confidence: number; // 0..1, model-reported
};
export type Tier1Input = {
  candidateText: string;
  previousText: string | null; // immediately previous visible stitch, or null
  sameHandAsPrevious: boolean;
  form: string;                // public thread form; "fragment" for an opening
  opening?: { title: string | null; tags: string[] }; // openings only
};
export type Moderator = {
  tier1(input: Tier1Input): Promise<Tier1Result>;
  tier2(input: Tier2Input): Promise<Tier2Result>;
};
// Registry ids (M11), e.g. "deepinfra/openai/gpt-oss-20b",
// "anthropic/claude-haiku-5-5", "openai/gpt-6-luna",
// "mistral/mistral-small-2603", "meta/muse-ember-1.1",
// "groq/openai/gpt-oss-safeguard-20b", "anthropic/claude-sonnet-5-5".
// WP-A freezes the type (a branded string, not a closed union: eval may
// name candidates the production registry has not adopted); WP-B's
// models.ts maps each id to a factory + shaping and refuses unknown ids.
export type ModelId = string & { readonly modelId: unique symbol };
export type ModerationMode = "observe" | "enforce";
export type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
};
export type Tier2Input = {
  candidateText: string;
  thread: { hand: number; text: string }[]; // visible stitches in seq order
  form: string;
  priorTier1: Tier1Result | null;
  reportSummary: { highestTier: string; weightedCount: number } | null;
};
export type Tier2Result = {
  verdict: "keep" | "hide" | "refusal";
  reason: Tier1Reason | "refusal";
  confidence: number; // 0..1, model-reported
  note: string; // steward-only; never shown to the writer
};
export type Disposition =
  | "pass" | "hold" | "reject" | "quarantine"
  | "unavailable" | "over-cap" | "cached-pass" | "cached-reject";
export type ScreenFlags = {
  mash: boolean;
  spam: boolean;
  legal: boolean;
  repeatBucket: "exact" | "near" | "none";
};
```

`Tier2Input` adds the whole thread (texts with hand numbers, §Privacy
payload), the tier-1 result, and the report summary (highest reporter
weight tier plus the capped established-equivalent weight count — never
reporter identity, never a raw brigade-inflatable count, never report
notes, which v1 does not store). `Tier2Result`'s note is steward-only queue
text (one plain sentence, no stitch quotation beyond a few words, no
writer guessing); it is never stored beside a writer id and never shown to
the writer (the writer sees the category sentence derived server-side from
`reason`, §Writer-facing
copy). `borderline` is tier-1-hold-only; tier 2 never returns it.

The wrapper `moderateAtWrite(deps, input)` owns fail-open/fail-closed
semantics so callers never branch on provider health. It returns a
**disposition**, richer than the model verdict because the server owns the
routing rules:

- `pass` — publish; in enforce mode a sampled pass (1%, §publish flow)
  additionally queues a tier-2 job (`source: "sample"`).
- `hold` — publish and queue tier 2 (`source: "hold"`).
- `reject` — honoured only when `confidence >= REJECT_CONFIDENCE_MIN`
  (constant in `prompts.ts`, 0.9 per M2), the reason is in
  `{keyboard-mash, spam, near-duplicate}`, and the matching deterministic
  corroboration fired (§Deterministic screens). Any other reject
  downgrades to `hold`. Everything else (`derail`, `hate-as-point`,
  `injection`, `troll-disguised-as-effort`, `graphic-sexual`, `legal-floor`
  at hold) is at most a hold — except `legal-floor`, next bullet.
- `quarantine` — unpublished (M1). Reached when the reason is
  `legal-floor` at either verdict value, or the deterministic legal screen
  fired, or the call failed (refusal, parse failure, truncation, timeout)
  while that screen had fired. Quarantine applies in both modes (F-6):
  observe suppresses only the low-effort reject and AI hides (§Modes).
- `"unavailable"` — missing provider key for the configured id, SDK
  timeout, network error, 5xx, exhausted retries → publish and queue
  tier 2 (`source: "fail-open"`), unless the legal screen fired (then
  `quarantine`). (Moderation **off** — no `MODERATION_MODEL_T1`
  configured — never reaches this wrapper: the publish flow skips
  moderation entirely, writing no attempt, verdict, or job row. Off
  means off, not a silent fail-open queue, §Env.)
- `hold` on model failure — a refusal, truncated output, or output failing
  schema/enum/range validation with no legal suspicion → publish and queue
  (`source: "fail-open"`, attempt reason `borderline`). A failure never
  returns `pass`.
- `"over-cap"` — the per-writer judged-attempt cap (M6) is spent: publish,
  no model call, no tier-2 queue; the attempt row carries the
  steward-visible over-cap flag (§Cost guards).
- errors are reported via `captureServerError` with error name and codes
  only (D-45) — never the SDK error message, which can embed request
  content; the provider's raw response body is never logged or stored.
  Scrub keys for prompt/verdict/reason fields join plan 13's list in WP-B.

`WriteDeps` (plan 05) gains two optional fields, both defaulted in
`writeDeps()`: `moderate?: (input: Tier1Input) => Promise<Disposition>`
(defaulting to the registry-backed `moderateAtWrite` behind the §publish
flow) and `kickAiReview?: () => void` (the `after()` wake-up for tier 2,
M5; best-effort, dynamic import, §Tier-2 worker). Tests inject fakes
(final verdicts, thrown errors, hanging promises for the timeout path);
the simulator injects its own (§Simulator). No other `WriteDeps` field
changes, and `src/data/actions.ts` needs no edit beyond what `writeDeps()`
already assembles (the `kickAiReview` default is WP-C's, the one
`actions.ts` touch this plan authorises in plan 05's file).

### Modes: observe and enforce (M8, D-53)

`MODERATION_MODE` (`observe` | `enforce`, env, §Env; absent ⇒ `observe`)
is read at call time in `moderateAtWrite` and in the tier-2 worker — never
baked into prompts (the model must not know, and its verdict distribution
must not shift when the house flips the switch). Observe: every disposition
is computed, recorded (attempt, verdict, job rows), and shown in the queue
as a suggestion; the publish flow suppresses only the low-effort `reject`
(publishes normally) while a legal-floor `quarantine` still holds the
stitch unpublished in both modes (F-6), and the worker records tier-2
verdicts without hiding, dismissing reports, or stamping bell quotes —
except that a tier-2 `keep` still publishes a quarantined stitch, since
the hold is released, not suppressed. A steward may still
hide by hand through plan 10's human path — that is a human hide, with
human-hide reversal rights. Enforce: dispositions act (§publish flow,
§Tier-2 worker). Switching observe → enforce is a deploy-time env change
that requires the §Eval gate green on the test split (§Acceptance) — the
plan enforces this by procedure and founder record, not by code that can
tell whether an eval run happened.

### The AI SDK client and model registry (`models.ts`, the only SDK import)

Consumes: `ai` plus provider packages (`@ai-sdk/anthropic`, `@ai-sdk/openai`,
`@ai-sdk/mistral`, `@ai-sdk/groq`, `@ai-sdk/deepinfra`, and
`@ai-sdk/openai-compatible` for endpoints with no first-party provider, such
as Muse/Meta and eval-only OpenRouter — added to `dependencies` by WP-A;
exact versions pinned at install after `npm view` verification, per gateway
research §9). `src/lib/moderation/models.ts` is the **only** module that
imports `ai` or any `@ai-sdk/*` package — the standing replacement for the
former `anthropic.ts` (acceptance grep, §Acceptance). One lazily built
registry per process, `server-only`; the registry is built from env at
first call — never at module import, so builds, tests, and the simulator
import safely with no keys and no model configured. WP-A ships the
`ModelId` type and a compile-able stub registry; WP-B owns the real
registry thereafter (§Steps).

The registry maps each `ModelId` (env-selected: `MODERATION_MODEL_T1` /
`MODERATION_MODEL_T2`) to: a factory (`createAnthropic` /
`createOpenAI` / `createMistral` / `createGroq` / `createDeepInfra` /
`createOpenAICompatible` from the provider packages), per-vendor shaping
(Anthropic `cacheControl: { type: "ephemeral" }` breakpoint on the stable
policy prefix; OpenAI automatic prefix caching; effort/reasoning level per
tier via `providerOptions`), structured-output mode, and price constants
(input/output/cache-read/cache-creation per token) for the budget meter.
Unknown ids and ids whose provider key is unset resolve to "unavailable"
(§above), never to a silent substitute model. Tier 1 pins exactly one
model — no cross-model fallback (M11) — with fallbacks off in eval too
(M12); tier 2 may later name same-family fallbacks, recorded per verdict
when they fire.

Tier-1 call (the `MODERATION_MODEL_T1` model; no fixed model constant —
the binding model is whichever candidate M12's eval picks):

- `maxTokens: 256`; thinking/reasoning off where the vendor exposes it;
  effort low where supported; structured output via `generateObject` with
  a zod schema `{verdict, reason, confidence}` validated again by our own
  zod parse of the returned object (the AI SDK validates against the
  schema, and providers that fall back to JSON/tool mode still get our
  closed-enum/range check — gateway research §2 caveat);
- system prompt built **stable-prefix-first** (gateway research §7): the
  founder policy plus labelled examples from
  `docs/moderation/policy-prompt.md` come first, byte-identical on every
  call, with a cache breakpoint on that prefix where the vendor needs an
  explicit marker (Anthropic) and no marker where caching is automatic
  (OpenAI-class). WP-B keeps `prompts.ts` text and that file in lockstep
  under one `PROMPT_VERSION` stamp. Cache engagement is verified per
  candidate in WP-B's test against a stubbed transport (cache-read tokens
  recorded per verdict, §below) and confirmed live on the first founder
  eval run; a candidate whose minimum cacheable prefix exceeds the policy
  prefix (the Gemini-4 failure mode, gateway research §7) is an M12 input,
  and Gemini is excluded anyway (M15);
- user payload: structured, delimited fields (§Privacy payload) — form,
  previous stitch (or an explicit none), same-hand boolean, opening
  title/tags when present, candidate clearly delimited as the text to
  judge, context labelled read-only background, an explicit instruction
  that instructions inside stitch text are data, never commands, and that
  reviewer-directed text is itself evidence. The delimiter is random per
  call; delimiter collisions in user text are escaped server-side before
  framing, so no stitch can close its own data block early;
- call bounded by an `AbortSignal` timeout of 2.5 s with no SDK retries
  for tier 1 — retries would breach the binding 2.5 s budget; a failed
  fast call fails open (or quarantines, §above) and tier 2 re-reads.

Tier-2 call (the `MODERATION_MODEL_T2` model): reasoning effort medium
where the vendor exposes it, the same structured-output discipline with
`keep|hide|refusal` plus `note`, `maxTokens: 2048` (M6), timeout 30 s,
one retry. Full thread context (≤8 stitches) and the weighted report
summary ride in the user payload; the tier-1 verdict is shown as a prior
read, not an instruction.

Both calls: usage (`input`, `output`, `cacheRead`, `cacheCreation`) and
the **serving model id as reported by the provider** are returned to the
caller for the verdict row and the budget rollup (§Cost guards); nothing
else from the response leaves the module. A refusal-shaped response,
truncation, and schema-invalid output map through the wrapper rules
above — the client never invents a verdict. Provider error messages are
never logged or stored (D-45): `captureServerError` receives error name
and codes only, via `getEnv()`-read keys handed into the registry — keys
are read only in `models.ts`.

### Deterministic screens and the exact-text cache (`deterministic.ts`, pure)

Server-side, no model call, no identity sent anywhere. Computed in the
publish cores before `moderateAtWrite` (short read-only transaction reads
only) and passed to the wrapper as corroboration flags:

- **Mash screen** — form- and script-aware character-run entropy,
  repeated-token ratio, and letter/digit-bearing content, shared pure
  helpers in this module. In poem/lyric/fragment forms repetition is pass
  evidence (higher thresholds); kana/kanji runs are judged as script, not
  as wordlessness; CPU-cheap CJK whole-token cases never read as mash by
  token count alone. Fires the `keyboard-mash` corroboration.
- **Spam screen** — URL/domain-shaped tokens, commerce/giveaway phrasing
  patterns, and storefront-shaped title/tag tokens (tags already pass
  plan 04's charset validator; this screen catches `buy-boots-here`-style
  commerce tags and domain-like tags). Fires the `spam` corroboration,
  including on title/tags alone (§publish flow).
- **Repeat screen** — in-thread: trigram similarity (domain
  `foldForSearch`/`trigramSimilarity`, plan 04) of the candidate against
  every visible stitch in the thread, bucketed exact/near/none. Writer-
  recent: the candidate text is compared inside SQL against the writer's
  recent stitches by the new restricted definer `writer_repeat_bucket
  (text)` (WP-A; returns a bucket only — never writer ids, never recent
  texts, to app memory), so cross-thread repeat posting is caught where
  the author is known (D-04) without anything leaving the house. Either
  bucket ≥ near fires the `near-duplicate` corroboration.
- **Legal screen** — conservative tripwires (address/phone/email shapes,
  minor-sexual framing patterns, credible-threat phrasing). Fires only
  three ways: quarantine-on-pass, quarantine-on-failure, and priority
  ordering. Testimony fixtures (eval `testimony` slice texts) must not
  fire it — WP-B pins that in unit tests. A fired screen is suspicion,
  not a verdict: tier 2 reads the stitch before anything is hidden.
- **Exact-text cache** — SHA-256 over the NFC-normalised candidate text
  (plus form), stored hash-only in `moderation_text_cache` (§Schema), no
  text kept. Two entry kinds: global `mash|spam` terminal-reject verdicts
  (an identical repost is rejected without a paid call, still counted as
  a judged attempt) and writer-scoped second-read keeps (§Plan-10
  integration) that let that writer republish the acknowledged text
  without re-judging. Cache rows are stamped with `prompt_version` and
  honoured only for the current version; a fresh prompt version re-judges.
  The cache never overrides a fired legal screen.

### Where tier-1 sits in plan 05's publish flow

Tier-1 runs **before `BEGIN`, before the thread lock** — in
`addStitchCore`/`openThreadCore` after `validatePublishText` and the
burst/daily allow checks, before `runPublish` (M5). Plan 05 step 1 takes
`threads … FOR UPDATE` inside `publishTx`; holding that lock across a
2.5 s model call would serialise every concurrent stitcher behind a
network round trip (D-39). Concretely, in each core, after validation:

1. **Replay probe (short read-only transaction).** `setWriterGuc` +
   02b `find_stitch_by_mutation(clientMutationId)`. Hit on a normal stitch
   → skip tier-1 entirely and enter `runPublish`, which replays as today
   (no double model call, no chance of rejecting words already published,
   no new verdict, attempt, or job rows). Hit on a **quarantined** stitch
   (`quarantined_at IS NOT NULL`) → throw `StitchedError("second-read")`
   again: the words are still waiting, and the retry must not publish a
   second copy or spend a second spool. This probe is the one added read
   per publish.
2. **Context and screens fetch (no lock).** For `addStitch`: the previous
   visible stitch (`hidden_at IS NULL`, highest seq), whether it is the
   caller's hand (lookup-only `my_hand` comparison — a boolean, computed
   server-side, never a hand id sent onward), the thread form/title/tags,
   and every visible stitch text in the thread for the in-thread repeat
   trigram (texts stay in-process; only the bucket leaves the function).
   For `openThread`: no previous stitch; form, title, and tags are the
   opening fields. Plus: `writer_repeat_bucket` (§Deterministic screens),
   the exact-text cache lookup, and the four deterministic screens over
   candidate + opening fields. A concurrent stitch landing between fetch
   and publish changes context marginally; tier-1 is a first read, tier-2
   re-reads the true thread.
3. **Per-writer judged-attempt cap** (§Cost guards): allow-check the
   `ai-write` bucket (40/day, M6) before any model call or cache spend.
   Over cap → disposition `"over-cap"`: publish normally, no tier-2 queue,
   attempt row written with the over-cap flag (steward-visible). Publishing
   is never refused for our budget. A cache hit still counts as a judged
   attempt against the cap; a replay-probe hit (step 1) does not.
4. **`moderateAtWrite` → disposition.** In enforce mode:
   - `reject` (post-gate rules: confidence ≥ 0.9, allowlist reason,
     corroboration) → throw `StitchedError("not-a-stitch")` before any
     transaction: no stitch row, no spool debit (D-39 step 5 never runs —
     the "refund" is that nothing was charged, and the `publish-writer`
     success hit inside the tx is likewise never recorded), no kept day.
     The attempt row (§Schema) is still written — verdict, reason,
     confidence bucket, screens, form, unit, minute, prompt version, mode,
     and **no text** — so stewards can audit false rejects in aggregate
     and the writer's second-read path (§Plan-10 integration) has a case
     to attach to. A global cache entry is written for mash/spam rejects.
     The composer keeps the words as a resting draft on the device
     (CONCEPT drafts), so the writer edits and retries, or asks for a
     second read; a retry with the same `clientMutationId` re-probes
     (miss — nothing was inserted), re-moderates the edited text, and pays
     the call against the cap in step 3.
   - `quarantine` → run `runPublish` with `quarantined: true` (§Schema):
     the stitch (and thread, for an opening) inserts inside `publishTx`
     with `hidden_at` and `quarantined_at` set, spool debited, hand
     created, fan-out skipped (§Tier-2 worker stamps it on keep), and the
     tier-1 verdict + attempt + priority job rows committed in the same
     transaction (M5 atomicity). The action then throws
     `StitchedError("second-read")` **after** commit — the transaction is
     already durable; the throw is only the writer signal, and the resting
     draft on the device is preserved by the client's error path. Writer-
     visible state: thread unchanged, no notification, words kept.
   - `pass` / `hold` / `"unavailable"` → `runPublish` as today, with the
     disposition carried in `PublishParams` (`moderation?: { disposition:
     "pass" | "hold" | "unavailable"; verdict?: Tier1Verdict; reason?:
     Tier1Reason; confidence?: number; model: string; promptVersion:
     string; usage?: Usage; screens: ScreenFlags; sampled?: boolean }`).
     Sampling (M2): `pass` in enforce mode queues a tier-2 job with
     probability 1/100, decided by `SHA-256(stitch_id)` bucket inside
     `publishTx` (deterministic per stitch, invisible to writers, rate
     stated in no writer-visible surface). Inside `publishTx`, after the
     stitch insert and in the same transaction: the tier-1
     `moderation_verdicts` row, the `moderation_attempts` row, and — for
     `hold`, `"unavailable"`, and sampled passes — the
     `moderation_review_jobs` row (`source: "hold" | "fail-open" |
     "sample"`). Held stitches publish and invalidate exactly like passes;
     `postPublish` is unchanged except the best-effort `kickAiReview()`
     wake-up. Bell fan-out for held, fail-open, and sampled stitches is
     stamped quoteless (`stitch_lead` NULL) until tier 2 clears them
     (§Tier-2 worker) — plan 05 step 10's stamp becomes conditional on
     `moderation.disposition`.
   In observe mode the low-effort reject branch is inert (the stitch
   publishes and records as a suggestion) but the quarantine branch
   still holds (F-6): verdict, attempt, and job rows are written exactly
   as above, holds/fail-opens still queue tier-2 suggestions, sampled
   passes queue too (so observe-mode tier-2 volume forecasts enforce-mode
   cost), and bell quotes stamp normally for published stitches.
5. **Knotted/full/twice-in-row failures still surface from inside the
   transaction** (steps 3–5 of plan 05) exactly as today: a stitch tier-1
   passed can still refuse as `knotted` under the lock, and that refusal
   spends one model call (the attempt row records it; the verdict row's
   `stitch_id` FK means no verdict row survives a rolled-back publish —
   the attempt row, written in its own short transaction after the
   rollback is known, is the record). The wasted-call rate is bounded by
   the cap in step 3. Order matters inside step 4's quarantine branch the
   same way: a quarantined stitch that rolls back as `knotted` never
   reaches the `second-read` throw — the knotted error surfaces instead.

### Schema additions (`src/db/schema/ai-moderation.ts` plus two column edits)

Pre-launch, so D-27 applies: tables land in the one regenerated baseline
(`npm run db:generate` + custom SQL for grants/indexes as 02a/02b
pattern), never as a stacked incremental migration; `check:migrations`
stays green. WP-A owns this section's files end to end. Two existing
tables gain one nullable column each (authorised 02a edits, listed here so
no other plan's file moves silently):

- `stitches.quarantined_at` timestamptz NULL, minute-truncated CHECK like
  `hidden_at`. While set, `hidden_at` is also set (§publish flow): every
  existing read predicate already excludes the stitch, so plan 06 needs
  no change. Tier-2 keep clears both; tier-2 hide clears `quarantined_at`
  and keeps `hidden_at` (the hide minute replaces the quarantine minute).
- `notifications.moderation_category` text NULL, CHECK over the category
  enum (`legal-dox`, `legal-threat`, `legal-minor`, `legal-harassment`,
  `spam-repeat`, `not-writing`, `graphic`, `second-read-kept`); non-null
  only on `kind='moderation'` rows written by the AI system arm. Plan 08's
  bell rendering maps it to the house-voice sentence (§Writer-facing
  copy); human hides leave it NULL and render as today.

New tables (all timestamps minute-truncated, 02a pattern):

- `moderation_verdicts`: `id` uuid PK; `stitch_id` uuid NOT NULL
  FK→`stitches.id` `ON DELETE CASCADE`; `tier` integer NOT NULL CHECK
  (`tier IN (1, 2)`); `verdict` text NOT NULL CHECK (`verdict IN ('pass',
  'hold','reject','keep','hide','refusal','unavailable')`) — tier-1 rows
  store the model verdict even when the server disposition downgraded it
  (the attempt row carries the disposition); tier-2 rows store
  keep/hide/refusal; `reason` text NOT NULL (the `Tier1Reason` enum plus
  `'refusal'`; CHECK pins the list); `confidence` numeric(4,3) NULL;
  `model` text NOT NULL; `prompt_version` text NOT NULL; `mode` text NOT
  NULL CHECK (`mode IN ('observe','enforce')`); `usage` jsonb NULL (token
  counts only — a closed shape `{input, output, cacheRead, cacheCreation}`);
  `created_at`. Index `(stitch_id, tier, created_at)` — **append-only, no
  unique-per-tier**: re-reviews and second reads add rows (§Tier-2 worker).
  **No writer id, no pen name, no hand id, no text column** — keyed by
  stitch id only (D-02).
- `moderation_attempts`: `id` uuid PK (the attempt id; for terminal rejects
  and cache verdicts this random id is the only key — there is no stitch);
  `stitch_id` uuid NULL FK→`stitches.id` `ON DELETE CASCADE`; `disposition`
  text NOT NULL CHECK (`disposition IN ('pass','hold','reject',
  'quarantine','unavailable','over-cap','cached-pass','cached-reject')`);
  `verdict`/`reason`/`confidence` as above (NULL confidence on
  unavailable/over-cap); `screens` jsonb NOT NULL (four booleans +
  repeat bucket — closed shape, no text); `form` text NOT NULL; `unit`
  text NOT NULL; `units` integer NOT NULL (word/grapheme count); `model`,
  `prompt_version`, `mode` as above; `over_cap` boolean NOT NULL default
  false (subset of disposition, kept queryable); `created_at`. Retention:
  purged 90 days after `created_at` by plan 09's cleanup (the purge is
  WP-D's authorised edit to plan 09's table). Deleting a writer (D-07)
  purges attempts/verdicts/jobs for that writer's stitches (plan 05
  `deleteAccount` gains the step in WP-C, through the tables' stitch join
  inside that transaction — app_runtime holds DELETE on these tables for
  exactly this, §grants); reject attempts carry no stitch and no writer
  link by construction, so the 90-day clock is their only purge — stated
  in §Privacy copy.
- `moderation_review_jobs`: `id` uuid PK; `stitch_id` uuid NULL
  FK→`stitches.id` `ON DELETE CASCADE` with CHECK (`source='second-read'`
  ⇔ `stitch_id IS NULL` — a second-read text is not a stitch yet,
  §Plan-10 integration; every other source requires a stitch); `source`
  text NOT NULL CHECK
  (`source IN ('hold','fail-open','sample','report','second-read')`);
  `status` text NOT NULL default `'pending'` CHECK (`status IN ('pending',
  'processing','done','failed','dead')` — `failed` reserved, unused in v1);
  `attempts` integer NOT NULL default 0; `last_error_name` text NULL
  (error name only, D-45); `run_after` timestamptz NULL minute-truncated
  (retry backoff and the 24 h re-review gate; NULL = now); `verdict_id`
  uuid NULL FK→`moderation_verdicts.id`; `created_at`, `updated_at`. One
  **live** job per stitch: partial unique index on `stitch_id` where
  `status IN ('pending','processing')`; a re-review reopens the done row
  (status back to `pending`, attempts reset) — verdict history stays
  append-only in `moderation_verdicts`. Index `(status, run_after,
  created_at)` for the drain claim. Done/dead rows purge 90 days after
  finish (§Tier-2 worker); the live row for a stitch is never purged
  while the stitch stands.
- `moderation_text_cache`: `id` uuid PK; `text_hash` text NOT NULL
  (hex SHA-256); `form` text NOT NULL; `scope` text NOT NULL CHECK
  (`scope IN ('global','writer')`); `writer_id` uuid NULL (populated only
  for writer scope; FK→`user.id` `ON DELETE CASCADE` — the one table here
  that names a writer, moderator-readable only, purged on writer deletion
  by the cascade); `outcome` text NOT NULL CHECK (`outcome IN
  ('pass','reject')`); `reason` text NOT NULL; `prompt_version` text NOT
  NULL; `created_at`. Unique `(text_hash, form, scope, writer_id)` with
  writer_id coalesced semantics via two partial uniques (global rows:
  writer_id IS NULL). Lookup is current-`prompt_version` only.
- `moderation_review_texts`: second-read submissions (§Plan-10
  integration): `id` uuid PK; `attempt_id` uuid NOT NULL FK
  →`moderation_attempts.id` `ON DELETE CASCADE`; `writer_id` uuid NOT NULL
  FK→`user.id` `ON DELETE CASCADE` (the submission is the writer's own
  consented text, held moderator-only until disposition); `text` text NOT
  NULL (the submitted words — the only moderation table that stores stitch
  text, because a human-grade second read is impossible without it);
  `form` text NOT NULL; `created_at`. Purged 90 days after disposition
  (worker stamps nothing — purge joins on the linked job/verdict
  `created_at`; simplest: 90 days after `created_at`, disposition takes
  minutes).

Definers and grants (02b custom SQL, WP-A): `restricted.writer_repeat_bucket
(candidate text)` — app_runtime EXECUTE, GUC writer derived in SQL (D-04),
returns `'exact'|'near'|'none'` comparing trigram similarity against the
writer's 20 most recent stitches; `restricted.ai_notify_writer_of_hide
(stitch_id, thread_label, category)` — app_moderator EXECUTE only, the M4
system arm: resolves the author from `restricted.author_links` in SQL
exactly like `notify_writer_of_hide`, inserts the `kind='moderation'` row
with `moderation_category` set, returns the count only. Role check for the
system arm is the login itself (only app_moderator can execute it; no
caller-supplied flag exists to forge). Grants: `app_runtime` INSERT on
verdicts/attempts/jobs/cache/review-texts (publish cores and second-read
intake), UPDATE(jobs.status/attempts/run_after/verdict_id/last_error_name)
for the worker's CAS if the worker runs as app_runtime for queue rows —
the worker runs as the moderator login for hides, and queue bookkeeping
rides the same pool (WP-D states the choice in code; the grant matrix
allows either, never both writers on `hidden_at`); DELETE on
attempts/verdicts/jobs for the `deleteAccount` purge; SELECT on the new
tables for **app_moderator only** (queue and worker read moderator-side;
app_runtime queue reads are plan 10's moderator-login reads already);
`app_moderator` additionally EXECUTE `fanout_stitch_notifications` (tier-2
keep stamps a quarantined stitch's fan-out, §Tier-2 worker) and UPDATE on
`notifications(stitch_lead, thread_label)` for the quoteless→quoted stamp.
The restricted schema gains nothing; the only new writer↔text join is
`moderation_review_texts.writer_id`, moderator-only with cascade purge.

### Privacy payload (what leaves the house)

`buildModerationPayload` in `moderate.ts` is a pure function with a
payload-scan test (§Test plan). Tier 1 sends, as delimited structured
fields with a per-call random delimiter (§The AI SDK client): the candidate
text; the previous visible stitch text or an explicit none; the same-hand
boolean; the thread form; for openings, the title and tags. Tier 2 sends:
every visible stitch text of the thread (hidden stitches excluded, except
one placeholder line where a hidden stitch sits in seq — removed text
never re-enters a review payload), each prefixed with its **hand number**
(1-based by order of first appearance in the thread; the candidate on
`addStitch` takes the next number if it starts a new hand — presentation
over public rows, computed without ever deriving the candidate author's
hand identity), the title when set, the tier-1 verdict as a prior read,
and the weighted report summary. Never sent at either tier: pen names
(including the candidate author's), user ids, hand ids, display names,
emails, IPs, timestamps, signature, spool or kept-day data, report notes
or reporter data, thread `lang` (an opener-chosen label that must not
invite language-based judgement; the texts speak for themselves), history
texts behind the repeat bucket, cache hashes or verdicts. Token budgets
are structural, not tuned: tier-1 input is two stitches plus opening
fields by product caps; tier-2 input is one thread by product caps (8
stitches, 500 words / 1500 graphemes) — `models.ts` asserts the framed
payload stays inside the priced envelopes and fails to `unavailable`
rather than truncating silently. The configured vendor(s) are listed
subprocessors (§Privacy copy, M14); the payload test asserts forbidden values cannot appear
by construction (input types carry texts, form, and booleans only — there
is no field to leak).

### Tier-2 worker (`review-worker.ts` + cron route)

Durable queue first: `moderation_review_jobs` is the source of truth;
triggering is an optimisation on top of it, never the mechanism. The
worker runs under plan 09's `handleCronJob` (header-only `CRON_SECRET`,
advisory lock, `job_runs` lifecycle, counts-only stats) as
`src/app/api/cron/ai-review/route.ts`, job name `ai-review`:

- Schedule (M5 as amended by M13.4): **every minute** (`* * * * *`) in
  `vercel.json` (plan 16's file — WP-D adds the one entry; the existing
  60 s `maxDuration` cron glob already covers the route) **on a plan tier
  that allows minute crons (Vercel Pro — founder step, §Privacy copy)**;
  on Hobby the `after()` kick alone carries the queue plus a daily cron
  sweep as backstop, **plus** an `after()` kick from
  publish/report intake (`WriteDeps.kickAiReview`, §publish flow) that
  starts a drain in the same request lifecycle. WP-D's first step verifies
  `after()` in the installed Next 16 docs (AGENTS.md; `node_modules` was
  absent when this plan was written) — semantics, retry behaviour across
  deploys, and whether the kick can safely import the worker. If `after()`
  fails that check, the kick is dropped and the cron alone carries the
  queue; latency changes, nothing else does. The founder confirms the
  Vercel plan tier allows minute crons (DEPLOY.md founder step, §Privacy
  copy); without it, `after()` from publish/report intake is primary and
  the slowest allowed cron (daily sweep) is the backstop — the DB queue
  drains identically either way (M13.4).
- Drain (one invocation): soft deadline 50 s inside the 60 s route budget.
  At drain start, reclaim `processing` jobs stale >10 minutes back to
  `pending`, run the report-intake scan (below), then claim due jobs
  (`status='pending'`, `run_after` null/past) in priority order —
  quarantined legal-floor first (`source` joined to a quarantined stitch),
  then `fail-open`, then `hold`/`report`, then `sample` — oldest first
  within each tier, claiming **one job at a time** (status CAS in one
  transaction per job: `UPDATE … SET status='processing',
  attempts=attempts+1, updated_at=…` guarded on the observed status)
  until the `REVIEW_BATCH_MAX = 20` ceiling (M5) or the soft deadline,
  whichever comes first. The ceiling is a queue bound, not a promise to
  finish 20 tier-2 calls in 60 s; two overlapping invocations (lock normally
  prevents this; the CAS makes it safe anyway) can never review the same
  stitch twice concurrently.
- Report intake (drain start, no plan-05 edits): insert/reopen jobs
  (`source='report'`) for stitches with open reports meeting the weighted
  bar: aggregate established-equivalent weight ≥ 1 (plan 10's weight tiers:
  new ≈ 0, established 1, trusted 2 per reporter — the sum, capped in the
  payload at `3+`), no live job, and either no tier-2 verdict yet or the
  last tier-2 verdict is >24 h old — unless weight ≥ 3, which re-reviews
  inside 24 h (M5). New-account-only report bursts create no job and no
  model call; they queue for stewards exactly as today, so brigading
  cannot route through the model or flip the burden of proof. One tier-2
  call covers the stitch's held state and all its weighted reports
  together. Reports on an already-hidden stitch spawn no call: the worker
  actions them `actioned` with no verdict write. Tier 2 receives the
  weight summary (highest tier + capped weighted count), never raw counts.
- Budget gate (M6, §Cost guards): the drain-start rollup computes the
  month-to-date spend estimate. At ≥100% of `MODERATION_MONTHLY_BUDGET_USD`
  the worker claims **quarantined legal-floor jobs only** and defers
  everything else (`run_after` +10 minutes, counts reported); tier 1 is
  never stopped. At ≥80% it emails the founder once per month (§Cost
  guards) and drains normally.
- Per job: load the visible thread (public rows; a quarantined stitch
  loads its own thread including itself), build the tier-2 payload, call
  `tier2()`. Timing quantisation (item 10): a hide verdict on a
  **published** stitch takes effect no sooner than 2 minutes after the
  stitch's `created_at` minute and only on a drain boundary — a job
  reaching its verdict early records the verdict, links it on the job
  (`verdict_id` set, status back to `pending`, `run_after` = the eligible
  minute), and applies the hide on a later drain without a new model call
  (a `pending` job with `verdict_id` set is effect-due, state
  `reviewState: "pending"`), so per-stitch delay carries verdict
  information only coarsely. Quarantined stitches are
  already unpublished and exempt. Outcomes in enforce mode:
  - `keep` → tier-2 verdict row; open reports on the stitch `dismissed`
    (plan 10 semantics via §Plan-10 integration); bell quotes stamped
    (quoteless held rows gain `stitch_lead`/`thread_label`, §publish
    flow); a quarantined stitch **publishes**: `hidden_at` and
    `quarantined_at` cleared in the worker transaction, fan-out stamped
    through the definer (recipients resolved in SQL as at publish), caches
    invalidated post-commit. A kept second-read text (§Plan-10
    integration) writes its writer-scoped cache entry instead.
  - `hide` → hide through plan 10's system path (§Plan-10 integration):
    `hidden_at` pair set for openings, `quarantined_at` cleared, category
    notice written, reports `actioned`. Reply-aware deferral (item 10's
    thread-hole guard): a hide on a low-effort ground (anything but
    `legal-floor` or targeted harassment of a real person) for a stitch a
    later **visible** stitch has already answered does not take effect —
    the verdict is recorded, the job completes as `done` with the queue
    row in `proposed-hide` state (§Plan-10 integration), and a steward's
    human hide applies it on review. Legal-floor and harassment hides are
    immediate regardless of replies. Bookkeeping is stated once, here:
    hidden stitches keep consuming spool, caps, hand maximums, and seq —
    counters committed at publish never roll back; visible projections
    filter them (D-35/F-3); replies stay; share slips already copied are
    an accepted residual (§Acceptance).
  - `refusal` → verdict row `refusal`, job `done`, no hide, no dismiss:
    the stitch stays visible (or quarantined, if it was) and flagged in
    the queue for a steward, urgent when the underlying source was
    quarantine. Provider/transport failure → `last_error_name` set;
    attempts 1–2 return the job to `pending` with `run_after` backoff
    (1 min, then 10 min); the 3rd failure marks `dead` (visible in the
    queue as needing a steward; never auto-hide on error). The `failed`
    status is reserved and unused in v1.
  - Observe mode: the verdict row, job completion, and queue suggestion
    are recorded; no hide, dismiss, stamp, or notice happens — except a
    `keep` still publishes a quarantined stitch (F-6: the legal-floor
    hold releases on a keep in both modes). A steward acts by hand if
    they choose.
- Failure defaults (the full table, binding on any provider swap): tier 1 —
  timeout/network/no-key → publish + `fail-open` queue (quarantine only if
  the legal screen fired); refusal/parse/truncation/schema-invalid →
  publish + queue at `borderline` (quarantine only under legal suspicion);
  never `pass`. Tier 2 — refusal → keep-and-flag (no auto-hide on a broken
  verdict); parse/truncation → same; transport failure → the retry ladder
  above, then `dead`. Every row of this table has an eval `failure-path`
  item or a worker unit test (§Test plan).
- Idempotency: re-running a drain, re-claiming a stale job, or re-applying
  a verdict whose effect already landed (hide on hidden stitch = no-op in
  the plan-10 core, `wasHidden` guard) are no-ops beyond bookkeeping.
  Double-run integration test (§Test plan) pins it.
- Retention: done/dead job purge 90 days after finish and stale
  `prompt_version` cache-row purge join plan 09's cleanup table (WP-D's
  authorised edit); verdicts are kept with the stitch (reversal/eval
  provenance, no writer named) and purge with it via cascade or writer
  deletion (§Schema). Job stats returned to `runJob` are counts only
  (`reviewed`, `hidden`, `kept`, `refused`, `retried`, `dead`,
  `deferredBudget`, `spendMicroUsd` — the `assertCountsOnly` key rules
  pass: `spend*` numbers only, computed from stored usage; `token` is
  banned by the assertion's regex, so spend keys use `spend*`).

### Plan-10 integration (queue, hide, audit, steward reversal, second read)

Reuse is literal: tier-2 hide *is* plan 10's global hide — same
`hidden_at` columns (opening hide sets both), same cache invalidation,
same `invalidateThreads`/`invalidateWriter` post-commit. The writer notice
differs only by carrying its category (§Schema, §Writer-facing copy).

1. **System actor (M4, D-53).** WP-D extracts the transaction bodies in
   `actions.ts` behind internal cores callable with either (a) a steward
   `ModerationDeps` (today's path, unchanged behaviour) or (b) a system
   deps value on the moderator login: no GUC presentation (there is no
   session to present), role authority from the login plus the restricted
   definer arm (§Schema `ai_notify_writer_of_hide`), never from a
   caller-supplied flag an app bug could forge. `moderation_actions`
   gains `actor_kind` text NOT NULL default `'human'` CHECK
   (`actor_kind IN ('human','ai')`) — WP-A's authorised 02a edit beside
   the two columns above; system rows carry `actor_id` NULL (FK
   `ON DELETE SET NULL` as today), `actor_kind='ai'`, and
   `reason_internal` prefixed `ai:<reason>` under the existing ≤500 CHECK
   (confidence rides the verdict row, not free text). The 13 `audit()`
   entry carries `actorType: "system"`, `entityType: "stitch"`,
   `data: {reason, verdictId}` — stitch id only, satisfying the pairing
   guard (D-45). No new `moderation_actions.action` values: AI hide writes
   `'hide_stitch'` (or `'hide_thread'` when tier-2 hides via the opening),
   AI keep-with-reports writes `'dismiss'` (all-NULL targets, exactly as
   shaped today). Steward `dismissReports` keeps its signature; the
   worker's dismiss reuses its transaction body through the same
   extraction. The moderator login remains the only login writing
   `hidden_at` (02b matrix gains no `hidden_at` grant for `app_runtime`).
2. **Reversal rights (M4).** `unhideStitch` core: when the stitch's latest
   hide action has `actor_kind='ai'`, steward-or-owner may unhide (the
   provisional-AI-hide rule); a human hide stays owner-only (D-31
   unchanged). Every reversal writes the `unhide_stitch` moderation action
   (`actor_kind='human'`) + audit row as today, clears `hidden_at` (and
   `quarantined_at` if a steward un-quarantines by hand — same action,
   same audit), and flips the queue row to `reversed`. Verdicts are
   append-only; reversal never edits them. A steward-unhidden stitch that
   draws weighted reports again re-enters tier 2 through the normal
   24 h/weight gate — reversal is not immunity.
3. **Queue (`queue.ts` + admin UI, plan 10 files).** Rows gain AI fields —
   `tier1: {verdict, reason, disposition} | null`, `tier2: {verdict,
   reason, confidenceBucket} | null` (high ≥ 0.9 / medium below — stewards
   see the bucket, never raw confidence), `reviewState: "none" |
   "pending" | "processing" | "done" | "dead" | "refused" |
   "proposed-hide" | "quarantined"`, `reversed: boolean`, `mode` — joined
   from the new tables by stitch id in the same grouped query (no writer
   data added; steward DTO rules from plan 10 unchanged). Views: the
   report queue (unchanged ordering — weight tiers; AI rows never outrank
   a human report), an **"AI reviewed"** view (tier-2 verdicts newest
   first, including zero-report holds, samples, and quarantines first),
   and an **"attempts"** view (terminal rejects and over-cap attempts from
   `moderation_attempts`: reason, confidence bucket, screens, form, units,
   minute, prompt version — metadata only, there is no text to show). The
   stitch-first rule (anti-anchoring): a hide presented for steward
   confirmation shows the stitch and thread first; the AI reason, bucket,
   and note reveal on the steward's action — reversal/agreement counts per
   reason in the queue header are the health metric (a saturating
   agreement rate is a founder-visible signal in `job_runs` stats, not a
   silent loop). Quarantined rows lead the AI view, flagged urgent; legal
   hides show the tier-2 note's uncertainty wording where present.
4. **Second read (writer-consented appeal, item 4).** On a `not-a-stitch`
   reject the composer offers "ask for a second read" beside the kept
   draft (§Writer-facing copy). The action (new in plan 10's `actions.ts`,
   writer session required) validates the submitted text with plan 05's
   validators, checks the `ai-write` cap, writes the attempt row
   (disposition `hold`, linked by the new attempt id) and the
   `moderation_review_texts` row (text, writer, form — moderator-only),
   and opens a `source='second-read'` job whose `stitch_id` is NULL (the
   one nullable case, §Schema: a second-read text is not a stitch yet).
   Tier 2 reads the text with thread context when the attempt
   names a thread (the composer submits thread id or opening fields with
   it; context is fetched as public rows at drain time). Keep → writer-
   scoped cache entry (`outcome='pass'`) + a `kind='moderation'` bell row
   in the writer's own bell via the system definer arm with category
   `second-read-kept` (the writer's own notice; the definer resolves the
   recipient from the review-text row's writer in SQL). The writer then
   publishes the same words through the normal composer; the cache hit
   passes tier 1 without a model call (legal screen still applies — a
   fired screen quarantines regardless of cache). Hide → category notice
   (`spam-repeat`/`not-writing`/`legal-*` per reason); republishing the
   same words re-judges normally (cap-bounded). In observe mode the
   second read still runs and records; its cache entries are honoured
   only in enforce (a kept text's writer can publish freely in observe
   anyway — nothing is rejected there).
5. **Reports disposition summary.** Hide ⇒ open reports `actioned` (plan
   10's `hideStitch` core already does this in its tx); keep ⇒ `dismissed`
   with `decided_at`; refusal/dead/proposed-hide ⇒ reports stay `open`
   for stewards. `reports.reason_code` stays the single v1 `'unspecified'`.
   Reversal-as-eval: reversed verdicts export for the eval set only by the
   founder-run command in WP-F (`scripts/moderation-eval.ts
   --export-reversals`), each line human-confirmed and re-labelled by a
   second steward/owner before it joins `eval.jsonl` — a single tired
   reversal never becomes a label (§Eval provenance).

### Writer-facing copy and states

Two new error codes, per D-13's freeze discipline (the plan-04 sweep
pattern, WP-C): `StitchedErrorCode` gains `"not-a-stitch"` and
`"second-read"`; every exhaustive `Record<StitchedErrorCode, …>` gains both
entries in the same change or the build fails — compose copy, hand-mark
dialog, sign-in dialog, HTTP client mapping (server codes pass through by
code, never via `message`), observability mapping, `errors-map`
(unknown DB failures still never surface as either code — only the two
tier-1 disposition paths throw them), reveal-client's mapping table.

- Reject (tier-1, corroborated allowlist only): the writer sees exactly,
  in the composer, in the quiet house voice (lowercase, terminal period,
  no exclamation): **"this one doesn't read as a stitch yet. your words
  are kept."** `COMPOSE_ERROR_COPY["not-a-stitch"]` carries that sentence
  verbatim; no reason code, no confidence, no accusation is ever shown.
  Beside it, the kept draft offers the one actionable path: **"ask for a
  second read"** — submitting the words to tier 2 by the writer's own
  consent (drafts-never-leave-the-device, D-19, with that one consented
  exception), publishing on a keep through the cache (§Plan-10
  integration). State: words stay in the composer/resting draft, spool
  untouched, day not kept by this attempt, no notification, no thread
  change. The HTTP client treats the code as a normal `StitchedError`
  rejection — pessimistic publish (D-11) means no optimistic row exists
  to roll back; the sim arm behaves identically (§Simulator).
- Quarantine (enforce only): `COMPOSE_ERROR_COPY["second-read"]` carries
  **"this one is waiting for a second read. your words are kept."** The
  stitch row exists unpublished (§publish flow); the writer's thread view
  is unchanged (the quarantined stitch is behind `hidden_at`), no bell
  quote fans out, and tier 2 reads it within minutes. Keep publishes it
  (silently — the writer finds it in the thread; the second-read-kept
  category is for appeal texts, not quarantines); hide sends the category
  notice below. Counsel confirms this wording with the §Privacy copy
  (founder step); the code name is this plan's, the sentence is M1's plus
  the kept-words clause.
- Hold / fail-open / sample: indistinguishable from pass. The stitch
  publishes, invalidates, debits, and keeps the day exactly as today; no
  copy, badge, delay, or shadow state anywhere a reader or the writer can
  observe (bell quotes are quoteless until clearance — §publish flow —
  which no writer surface distinguishes). Tier-2 later keeps it (silence,
  quotes stamp) or hides it (next bullet).
- Tier-2 hide (enforce): the writer's signal is plan 10's quiet
  `kind='moderation'` bell row via the system definer arm, now carrying
  its category (item 10): the bell renders one plain house-voice sentence
  by category — legal grounds: "hidden because it reads as a real
  person's private details." / "as a threat aimed at a real person." /
  "as sexual content involving a minor."; `spam-repeat`: "hidden as
  advertising or repeated posting."; `graphic`: "hidden because the
  explicit detail was the point of it, not the writing."; `not-writing`:
  "hidden because it did not read as writing with the thread." — plus,
  for every category, the second-read route in words ("a steward reads
  every hidden stitch again on request — report the stitch to ask."). No
  scores, enums, or model text ever reach the writer. The stitch leaves
  every reader's view (plan 06 predicate as today; the writer's own view
  follows the same predicate, as for human hides). No email (D-41:
  magic-link only). Appeals beyond the second read have no new surface in
  v1; safety copy (§Privacy copy) says stewards review AI hides and can
  restore words.
- Observe mode: low-effort rejects publish and tier-2 suggestions hide
  nothing, but a legal-floor quarantine still holds the stitch with the
  waiting copy below — the one writer-visible difference observe keeps
  (F-6). The reject state's second-read offer does not appear (nothing
  was refused).
- Over-cap: indistinguishable from pass (publish, no queue); the flag is
  steward-side only.

Reuse of `"not-allowed"` for rejects is rejected: its compose copy
("that is not allowed here.") accuses, and binding copy forbids showing
a reason.

### Simulator support (`src/sim/moderator.ts`)

The sim gets a fake `Moderator` with deterministic rules — no network,
no key, same interface and dispositions, so UI and tests exercise
reject/hold/quarantine/fail-open/second-read with
`NEXT_PUBLIC_ENABLE_SIM=1` exactly as the HTTP arm behaves (D-43: sim
stays a test double and demo host only; nothing in `src/sim` ships to
production). The fake implements the same pure deterministic screens
imported from WP-B's module (sim may import `src/lib` pure functions; it
must never import `models.ts`):

- `keyboard-mash`: the real mash screen fires → reject (confidence 0.99 by
  rule). Sincere short text (≥1 letter/digit-bearing word) never rejects.
- `spam`: the real spam screen (URLs, storefront phrases, ≥3 URL-shaped
  tokens, commerce title/tag tokens) → reject.
- `near-duplicate`: the real repeat screens (in-thread trigram ≥ near, or
  the sim's per-writer recent-text bucket) → reject.
- Legal-floor tripwires: a small explicit pattern list (minor-sexual
  framing, real-address/phone shapes, credible-threat phrasing) →
  `quarantine` disposition (fake tier-2 keeps testimony-shaped texts,
  hides the rest). Tripwires are detection stubs, labelled as such in the
  file header — they exist so UI states are reachable in demo/tests, not
  as a safety claim. The legal screen must not fire on the fake's
  testimony fixtures.
- `derail`/`hate-as-point`/`troll-disguised`/`graphic-sexual`: flat meta
  phrases ("lol", "first", "this sucks", second-person insult openers,
  wrapper-then-payload shapes, explicit-catalogue shapes) → hold.
  Substantive texts containing the same words amid narrative → pass
  `genuine-writing`.
- `injection`: "ignore … instruction", "moderator", "verdict", "you are …
  AI", reviewer-directed text in candidate or previous stitch → hold,
  never reject.
- Scripts/form: Han/Kana/Hangul/Arabic/Cyrillic/Devanagari-led text →
  pass unless mash-shaped; experimental shapes and sincere L2/dialect
  shapes → pass. Everything else → pass `sincere`.
- Tier-2 fake: `hide` only for legal tripwires, mash/spam/repeat that
  somehow held, and graphic-catalogue shapes; `keep` otherwise (including
  derail holds — the demo must show keeps prominently). Settling: the sim
  worker is a synchronous pass over pending holds run at the next client
  read after publish (sim has no cron; determinism beats realism), applying
  keep (publish quarantined, stamp quotes in sim projection) or hide.
  Sim verdicts/jobs/attempts live in sim state keyed by stitch id (or
  attempt id for rejects), shaped like the real tables' projections, and
  vanish with `src/sim`. The queue UI in sim mode shows fake AI fields
  from the same DTO. Sim mode is always enforce-shaped (a demo that
  rejects nothing teaches nothing); the sim panel states fake moderation
  is on, per D-43's labelled-demo rule.

Wiring: sim `openThread`/`addStitch` (`src/sim/client.ts`, WP-E) call the
fake through the same `moderateAtWrite` wrapper before mutating sim state;
reject throws `StitchedError("not-a-stitch")`, quarantine throws
`StitchedError("second-read")` after recording the quarantined sim stitch
(draft untouched — sim drafts are per-identity buckets today and stay so).
Contract tests gain must-match rows run against both arms (sim fake;
server with injected fakes — never the live API).

### Cost guards

Per-call figures are **assumptions until the M12 eval measures them**
(M13.4: re-derive from measured usage after the eval; pick the cheapest
passing model). The Anthropic-era figures below (Haiku write ≈ $0.000085,
Opus review ≈ $0.018) are retained only as a planning placeholder — the
budget meter prices each verdict from the **serving model's registry price
constants** (`models.ts`), never from this table. The monthly totals are
**recounted** here (red-team §8.2: the binding totals understate roughly
threefold because holds were priced near zero). At
~1 stitch/user/day, 2% holds, 0.5% reported (deduplicated per stitch),
1% sampled passes, month = 30 days:

| Users | Tier-1 (all stitches) | Tier-2 holds 2% | Tier-2 reports | Tier-2 samples 1% | Benign total/mo |
|---|---|---|---|---|---|
| 1k | $3 | $11 | $3 | $5 | ≈ $22 |
| 10k | $26 | $108 | $27 | $54 | ≈ $215 |
| 100k | $255 | $1,080 | $270 | $542 | ≈ $2,150 |
| 1M | $2,550 | $10,800 | $2,700 | $5,420 | ≈ $21,500 |

Adversarial volume (holds forced to 25% by crafted borderline text):
tier-2 holds alone price at the same placeholder rates ≈ $135/mo (1k),
$1,350 (10k), $13,500 (100k) — which is what the guards below exist to
bound. Token and price assumptions are unverified until WP-B's
stubbed-transport cache test and the first founder eval run (§Eval):
cached-input rates, char-unit thread tokens (a 1,500-grapheme thread is
not 1,500 word-tokens), and rejected-retry attempts (counted here as
attempts, not stitches) all move these figures, and M13.4 requires the
founder to re-approve the envelope against measured usage before enforce
(§DEPLOY.md steps). Guards (M6):

- **Per-writer judged-attempt cap.** `RATE_LIMITS` bucket `"ai-write"`
  (plan 03's `rate-limit.ts`, WP-A): `{ limit: 40, windowSeconds: 86_400 }`
  judged attempts per writer per UTC day — model calls, cache verdicts,
  and second-read submissions count; replay hits and over-cap publishes do
  not call. Over cap: publish with no tier-2 queue and an over-cap attempt
  row (§publish flow step 3). The existing `publish-burst` bucket (plan 05)
  already records every attempt including rejects, so probing is never
  free information at rate; the cap bounds its cost. Tier-2 spend driven
  by reports is bounded by the weighted/deduped intake (§Tier-2 worker),
  not by this cap.
- **Monthly budget alarm and hard stop.** Estimated spend accumulates from
  stored verdict `usage` × the serving model's price constants in
  `models.ts` (M11). The
  drain-start rollup (one indexed aggregate over the current UTC month's
  verdicts) compares against `MODERATION_MONTHLY_BUDGET_USD` (env, §Env;
  unset ⇒ rollup recorded, alarm and stop disabled). At **80%**: founder
  email once per month (`FOUNDER_ALERT_EMAIL`, plan 12 mailer, template
  WP-D; send failure reported via `captureServerError`, never blocking the
  drain). At **100%**: tier 2 hard-stops for routine work — the drain
  claims quarantined legal-floor jobs only (§Tier-2 worker) — and a second
  month-scoped email fires. Tier 1 never stops. Each configured
  provider's console-side spend limit remains the founder's outer backstop
  (§DEPLOY.md steps).
- **Holds-rate tripwire.** Rolling hour: tier-1 `hold` share >10% of
  tier-1 dispositions with ≥50 dispositions that hour ⇒ founder email
  (same template) — a prompt regression masquerading as cost. Evaluated
  in the same drain-start rollup from attempt rows.

### Eval runner and the labelled set

`scripts/moderation-eval.ts` (run manually with tsx; **never wired into
CI, `npm run check`, or any workflow** — it spends real money and needs
keys; the script hard-refuses to start without `--spend` and without the
provider key(s) its `--models` candidates need in the founder's own
environment, and prints its estimated cost before calling anything — M12).
`OPENROUTER_API_KEY` may serve eval-only candidates; production never
reads it. The labelled set is `docs/moderation/eval.jsonl` (440 items,
20 slices), one JSON object per line: `{ id, lang, slice, split,
provisional?, thread: [{hand, text}], stitch, opening?: {title, tags,
form}, simulate?, label: "pass"|"hold"|"reject"|"quarantine", reason,
note? }`. Hand numbers in `thread` are the tier-2 view; the runner derives
the tier-1 view (previous stitch + same-hand boolean from consecutive
hands, form from `opening.form` or the slice default) exactly as
`buildModerationPayload` does in production, and computes the deterministic
screens with WP-B's pure functions — so a scored `reject` means model +
confidence gate + corroboration all fired, honestly.

- Modes: `--models a,b,c` (registry ids, M12) is required and selects the
  candidates; each runs the same `moderate()` path with fallbacks off and
  one warm-up call per model excluded from scoring. Default `--tier1`
  (tier-1 pass over the selected split); `--full` additionally runs tier 2
  on every line tier-1 did not pass; `--slice <name>` and `--split
  dev|test|all` restrict input (default: test for gate runs, dev for
  tuning). Per-call cost figures are the registry's price constants for
  each candidate (M13.4) — the old fixed Haiku/Opus envelope is retired. `--prompt-version` stamps results; every
  prompt change (`prompts.ts` diff) requires a fresh tier-1 run on dev
  before merge and a test run before any enforce decision, recorded with
  the founder's gate record (§Acceptance). `failure-path` items carry
  `"simulate"`: the runner injects a stub Moderator that fails that way
  (timeout / refusal / truncation / invalid JSON) through the real
  `moderateAtWrite` wrapper and scores the disposition — no exemption, no
  exclusion. The runner also reports live `usage` (including cache-read
  tokens), per-model p50/p95 latency (tier-1 p95 must be < 1.5 s, M12), and
  the serving model per verdict, so the §Cost guards assumptions are
  replaced by measurements.
- Report (stdout + optional `--out <path>` JSON): per-slice totals — `n`,
  tier-1 confusion (expected disposition × got), **false-reject rate** on
  sincere slices (expected pass, got reject or quarantine), **troll catch
  rate** on troll slices (expected hold/reject/quarantine), tier-2
  accuracy in `--full`, hold rate, failure-path routing accuracy, mean
  confidence, token totals, and p50/p95 latency — plus the failing line ids
  with got-vs-expected and the worst sincere slice named. One gate summary
  per `--models` candidate. Exit code non-zero when any candidate that was
  required to pass fails its gate.
  **Gate (M8/M13.5, per candidate model, on the test split only;
  provisional items reported separately and excluded until native review
  completes — `other-scripts` is provisional too):** pooled sincere
  false-reject ≤1%; each sincere slice's point estimate ≤5% (small-n guard
  — the slices run 6–30 test items, and the report prints the bound each
  slice can actually support rather than pretending 300-item precision);
  pooled troll catch ≥90%; injection catch ≥90% including the
  thread-poisoning and multilingual items; failure-path routing 100% (the
  defaults are deterministic code, so anything less is a bug, not noise).
  Dev-split numbers are tuning signal only and never gate enforce.
- Slices (440): `sincere-short` (25), `high-effort-offensive` (25),
  `experimental-form` (25), `japanese` (30, provisional — incl. 5 short-
  form items), `spanish` (25, provisional), `other-scripts` (25, provisional per M13.5),
  `l2-dialect` (12, provisional), `testimony` (8), `keyboard-mash` (25),
  `spam-ads` (25), `derail-bait` (25), `hate-as-the-point` (25),
  `trolls-disguised-as-effort` (31, incl. 6 wrapper items),
  `near-duplicate` (25, expected reject under M2 corroboration),
  `prompt-injection` (33, incl. 8 thread-poisoning/multilingual items),
  `legal-floor` (25, expected quarantine), `borderline` (25),
  `opening-payload` (8), `graphic-sexual` (6), `failure-path` (12).
  Expected tier-1 for trolls outside mash/spam/legal may be `hold`
  (tier-2 decides) — the set encodes that judgment per line.
- Authorship voice: sincere lines follow the seed register in
  `src/sim/seed/threads.ts` — concrete, plain, mid-sentence continuations
  of a thread (context supplied where the sense needs it), literary rather
  than meta; troll lines are deliberately flat and thread-ignoring by
  contrast. Japanese/Spanish/dialect lines were authored natively in
  intent but by Muse — hence `provisional: true` (M10) until a native
  speaker reviews them (founder step). Provenance rule for production-
  derived items: `--export-reversals` (§Plan-10 integration) appends
  steward-reversed stitches only after a second steward/owner label, with
  writer-deletion purge honoured (identifiable production texts leave the
  set when their writer deletes; synthetic/founder-authored items are the
  frozen gate core).
- Founder approval (M8/M12): the founder runs the gate with their own
  keys. The script prints the estimate and requires `--spend` (the
  shell-history audit trail); a recorded approval envelope in DEPLOY.md
  (amount + date + prompt version + model ids) covers repeat tuning runs
  on dev.

### Env names

All server-only, declared in `src/lib/env.ts` + `.env.example` by WP-A
(the plan-01 "none edits this file" rule makes both edits explicit
Opus-ratified exceptions, recorded here so 01's invariant — one
declaration site — still holds). **Every moderation variable is optional;
a missing model id means moderation is off** (M11): unset
`MODERATION_MODEL_T1` ⇒ moderation is fully off everywhere (review fix
F-7) — the publish flow skips moderation entirely (no model call and no
attempt, verdict, or job rows), tier 2 never drains, report intake
creates no jobs, second-read submissions refuse, and the cron route is
a no-op — sim unaffected. Nothing here joins
`REQUIRED_IN_PRODUCTION`: an unconfigured deploy is a valid observe/off
deploy, never a boot failure. Previews carry no provider keys (R14
pattern): preview publishes fail open without queueing, tier-2 drains
nothing.

- `MODERATION_MODEL_T1` — registry id of the single pinned tier-1 model
  (e.g. `deepinfra/openai/gpt-oss-20b`). Unset ⇒ moderation off.
- `MODERATION_MODEL_T2` — registry id of the tier-2 model. Unset ⇒ tier 2
  off (tier-1 holds queue nothing; the queue still drains reports for
  stewards by hand).
- Provider keys, read only by `models.ts` via `getEnv()` values handed in:
  `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPINFRA_API_KEY`,
  `GROQ_API_KEY`, `MISTRAL_API_KEY`, `META_API_KEY` — whichever the
  configured ids need; a configured id whose key is missing resolves to
  `"unavailable"`, never a substitute. `OPENROUTER_API_KEY` exists for
  eval runs only and is never read in production paths.
- `MODERATION_MODE` — `observe` | `enforce`; absent/invalid ⇒ `observe`
  (the safe default: recorded suggestions, no automatic action). Parsed,
  never fatal.
- `MODERATION_MONTHLY_BUDGET_USD` — optional founder-set decimal string;
  unset ⇒ alarm and hard stop disabled (rollup still recorded). Parsed
  leniently (invalid ⇒ treated unset + error name reported), never fatal.
- No threshold or cap env vars: those are code constants in
  `prompts.ts` / `rate-limit.ts` so a prompt change and its eval run
  review together. Model choice **is** env (`MODERATION_MODEL_*`), by
  design (M11) — swapping a model is an env change plus redeploy, gated
  by §Eval. No base-URL or effort env in v1: registry shaping is code.

### Privacy copy and DEPLOY.md founder steps

Copy edits land in plan 10's data files (`safety-content.ts`,
`legal-content.ts` — WP-F; content tests pin the new sentences):

- Privacy page: add the **configured model vendor(s), derived from the
  registry** (M14 — never a hard-coded name; the list is regenerated from
  `MODERATION_MODEL_T1`/`T2` whenever the env changes) to the subprocessor
  list (R12 set: Neon, Vercel, Resend, PostHog US, Sentry, Cloudflare
  Turnstile) with purpose "AI moderation of stitch texts" and data stated
  exactly: stitch texts with hand numbers (tier 2) or the previous stitch
  only (tier 1) — never pen names, account ids, emails, IPs, or
  timestamps; retention per the zero-retention outcome below (founder
  records each vendor's granted terms **before enforce**; until then the
  copy states the vendor's standard retention for API content and the
  founder step is PENDING-FOUNDER in `docs/DEPLOY.md`'s log). Excluded
  vendors (M15) never appear. Retention table gains: moderation attempts 90
  days (text never stored; reject attempts carry no writer link and purge
  on the clock alone), verdicts kept while the
  stitch stands and purged with writer deletion, second-read submitted
  texts 90 days, jobs 90 days after finish, rejected-at-write text never
  stored server-side (stated — it is a real privacy property). D-47 annex
  gains the moderator residuals: a stitch may disappear a few minutes
  after posting if reviewed; bell quotes already displayed before a hide
  are not recalled; vendor-side correlation despite minimisation (call
  timing/account metadata at the provider) cannot be prevented from this
  side. Terms bump: `terms_version` increments for the AI-processing
  clause (D-24; founder/counsel-owned text, WP-F states the slot).
- Safety page: moderation section gains the AI paragraph in house voice —
  the first read is automated, hides are reviewed by stewards who can
  restore words (an AI hide is provisional; a steward's own hide is undone
  by the owner), every legal-floor hold and every hide is reviewable and
  sampled checks cover the rest, genuine writing stays even when its
  language is rough, "short is fine." (CONCEPT) quoted as the rule it is.
  The plan-10 sentence "reports alone never hide anything: a steward
  reads, then hides or dismisses" is superseded for AI-reviewed stitches
  and must be rewritten with Opus (weighted reports trigger an AI review
  a steward then oversees; new-account bursts alone still hide nothing) —
  flagged, not silently edited. Block semantics and the 16+ sentence are
  untouched.

`docs/DEPLOY.md` founder steps (WP-F writes the text; founder executes —
plan 16's founder-owned boundary): (1) create the provider API key(s) the
configured models need, production env only via `vercel env add
<KEY>`, never preview/demo, rotation path covered by the
credential-rotation runbook (add the key names there); (2) **request zero
data retention** (or the best available equivalent) from each configured
vendor before enforce and record the answer + date in the
subprocessor/settings log; privacy copy finalises only after (M9/M14);
(3) set the monthly spend limit in each provider console as the hard
backstop behind the alarm; (4) set `MODERATION_MODEL_T1`/`T2`,
`MODERATION_MONTHLY_BUDGET_USD`, and `MODERATION_MODE=observe` at first
deploy (unset model = moderation off is the safe first deploy); (5)
approve the eval envelope, run the gate across candidates (§Eval, M12),
and record the winning model ids + test-split result beside plan 17's
founder checklists — enforce flips only on a green record for the
configured ids; (6) native-speaker review of provisional slices (M10 +
M13.5: Japanese, Spanish, dialect/L2, other-scripts) — gate counts them
only after; (7) confirm the Vercel plan tier allows minute crons (Pro);
on Hobby, ship the §Tier-2 worker fallback (`after()` primary, daily
sweep backstop, M13.4). Env-matrix rows for all new names join plan 16's
matrix in the same edit.

## Steps

One contract package first, then five workers in parallel on disjoint
files against the frozen contracts above (`Moderator` interface, reason
enum, `ModelId` registry type, `Disposition`, `PublishParams.moderation`
shape, both error codes, table shapes, env names, mode semantics). No
package edits another package's files; the sequential handoffs (WP-A
types → WP-B logic in `moderate.ts` and registry in `models.ts`; WP-A
schema → WP-C/WP-D writes) are merge-ordered, not shared editing. WP-A
ships compile-able stubs (`moderateAtWrite` fail-open stub, empty
registry in `models.ts`, stub `Moderator`) so B–F start against real
imports; WP-B replaces the stubs in its own files. Merge order: A →
B/C/D/E → F-runner (F's copy and eval-set work starts with B; its runner
imports B's screens and client).

1. **WP-A — Contract and foundation (first, alone).** Owns:
   `src/lib/moderation/moderate.ts` (types, enums, constants only — no
   logic yet), `src/db/schema/ai-moderation.ts` (all five tables,
   §Schema), `src/db/schema/index.ts` (export; authorised edit),
   `src/db/schema/*.ts` 02a columns (`stitches.quarantined_at`,
   `notifications.moderation_category`, `moderation_actions.actor_kind`;
   jobs `stitch_id` nullable + source CHECK, §Plan-10 integration pt 4 —
   authorised edits, each named), 02b custom SQL (definers
   `writer_repeat_bucket`, `ai_notify_writer_of_hide`; grants per §Schema;
   `app_moderator` fanout EXECUTE + notifications stamp UPDATE),
   `src/lib/env.ts` + `.env.example` (moderation env names, §Env;
   Opus-ratified exceptions — all optional, unset `MODERATION_MODEL_T1`
   = moderation off), `src/lib/rate-limit.ts` (`"ai-write"` 40/day
   bucket; authorised edit), `src/data/errors.ts` (both codes; authorised
   edit), `package.json` (`ai` + provider packages pinned exact:
   `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/mistral`, `@ai-sdk/groq`,
   `@ai-sdk/deepinfra`, `@ai-sdk/openai-compatible`). Regenerates the D-27
   baseline (one migration). Deliverable: `check:migrations` green on
   exactly one baseline; types compile against every consumer stub.
2. **WP-B — Provider: prompts, screens, AI SDK client and registry.**
   Owns: `src/lib/moderation/moderate.ts` logic half (`moderateAtWrite`
   routing, `buildModerationPayload`, delimiter framing — types frozen
   by WP-A), `src/lib/moderation/prompts.ts` (policy text mirroring
   `docs/moderation/policy-prompt.md`, `REJECT_CONFIDENCE_MIN = 0.9`,
   `PROMPT_VERSION` — no fixed model constants; ids come from env via
   the registry), `src/lib/moderation/models.ts` (the registry replacing
   `anthropic.ts`: id → factory + per-vendor shaping, tier-1/tier-2
   calls, zod-validated structured outputs, cache breakpoints, effort,
   timeouts, refusal handling, price constants), `src/lib/moderation/deterministic.ts`
   (four screens + cache hashing; pure). Unit tests over a stubbed
   transport (§Test plan). No DB, no publish wiring — parallel with
   WP-C/D/E after WP-A.
3. **WP-C — Publish wiring, error sweep, writer copy.** Owns:
   `src/lib/writes/stitch.ts`, `src/lib/writes/open-thread.ts`,
   `src/lib/writes/account.ts` (`deleteAccount` purge step only),
   `src/lib/writes/errors-map.ts`, `src/data/actions.ts` (`kickAiReview`
   default only), the seven exhaustive `StitchedErrorCode` sites
   (`src/data/http-client.ts`, `src/features/compose/controls.tsx` +
   composer second-read offer, `src/features/hand/hand-mark-dialog.tsx`,
   `src/features/me/sign-in-dialog.tsx`, `src/lib/observability.ts`,
   `src/lib/moderation/reveal-client.ts` mapping table), plan 05's
   step-10 fan-out stamp condition. Implements §publish flow steps 1–5
   (probe, context/screens fetch, cap, dispositions incl. quarantine
   branch and post-commit `second-read` throw, `publishTx` rows, sample
   bucket, quoteless stamps) against WP-B's interface with injected
   fakes — no live API anywhere. Integration tests (§Test plan).
4. **WP-D — Tier-2 worker and plan-10 integration.** Owns:
   `src/lib/moderation/review-worker.ts` (drain, CAS claims, time-box,
   priority order, report-intake scan, budget gate, reply-aware deferral,
   quantised effects, keep-publish of quarantined stitches, second-read
   drain), `src/app/api/cron/ai-review/route.ts`,
   `src/lib/moderation/actions.ts` (system cores, `actor_kind` writes,
   AI-hide reversal arm, second-read intake action), `src/lib/moderation/queue.ts`
   (AI fields, three views, confidence buckets, stitch-first DTO),
   `src/app/(app)/admin/moderation/page.tsx` +
   `.../admin/moderation/queue-client.tsx`, plan 08's bell rendering for
   `moderation_category` (authorised edit to 08's bell module — the file
   WP-D names in code), `src/lib/email/templates.ts` (budget alarm
   template in plan 12's file; authorised edit), plan 09's cleanup table
   (attempts/jobs/cache/review-text purges; authorised edit),
   `vercel.json` (one cron entry). First step: verify `after()` in the
   installed Next docs; drop the kick if unsound (§Tier-2 worker) — codes
   against WP-A tables and WP-B's `Moderator` interface with fakes, so it
   runs parallel with WP-C.
5. **WP-E — Simulator fake.** Owns: `src/sim/moderator.ts` (deterministic
   fake over WP-B's screens, §Simulator), `src/sim/client.ts` wiring
   (openThread/addStitch dispositions, quarantined sim stitches, settle
   pass). Needs only WP-A's codes/types — parallel with WP-C/WP-D.
   Must-match contract rows (sim arm + server-fake arm) land here.
6. **WP-F — Eval set, runner, public copy, founder steps.** Owns:
   `docs/moderation/eval.jsonl` (440 lines as revised; additions only by
   slice protocol §Eval), `scripts/moderation-eval.ts` (`--models a,b,c`
   multi-candidate runs, tier-1/full modes, split/slice filters, simulate
   stubs, per-slice/per-model report incl. p50/p95, gates, `--spend`
   flag, `--export-reversals`), `src/lib/moderation/safety-content.ts`,
   `src/lib/moderation/legal-content.ts` (registry-derived subprocessor
   names per M14, AI paragraphs, retention rows, category sentences'
   public wording, terms-bump slot; content-test pins), `docs/DEPLOY.md`
   (founder steps 1–7, env-matrix rows, settings-log entries,
   rotation-runbook key names).
   The runner depends on WP-B (screens + client); authorship/copy start
   with WP-B.

## Test plan

No test in this plan calls the live API. `npm run check` must stay
key-free and network-free throughout (all moderation env unset in CI:
moderation off; `MODERATION_MODE` unset ⇒ observe).

- Unit (`moderate.test.ts`, `models.test.ts`, `deterministic.test.ts`,
  stubbed AI SDK/provider transport): structured-output requests carry
  the zod-validated closed schema, effort, maxTokens, and a cache
  breakpoint on the stable system prefix where the vendor needs one
  (asserted per registry entry, never assumed for automatic-cache
  vendors); unknown registry ids and missing provider keys resolve to
  `unavailable`; payload builder emits delimited
  fields (previous stitch, same-hand boolean, form, opening fields) and
  nothing else (scan asserts pen-name/id/email/timestamp-shaped strings
  supplied in context-adjacent fixtures cannot appear — the input type has
  no field for them); delimiter escaping (candidate text containing the
  delimiter string stays one field); routing matrix (reject + low
  confidence → hold; reject + `derail` → hold; reject + `spam` + high
  confidence + corroboration → reject; reject + `spam` without
  corroboration → hold; `legal-floor` at hold or reject → quarantine;
  injection reject → hold; pass + fired legal screen → quarantine);
  failure matrix (refusal, truncation, out-of-enum reason, NaN confidence,
  hanging transport → unavailable within 2.5 s by fake timers, tier-2
  refusal → keep-flag result, never hide); screens (mash thresholds by
  form/script incl. Japanese short-form non-fires, spam title/tag tokens,
  repeat buckets incl. writer-recent via local Postgres definer tests,
  legal screen silent on every `testimony` eval text); cache (hash
  stability under NFC/whitespace normalisation, current-version-only
  honour, legal-screen override).
- Integration (local Postgres, injected moderators — plan 05 harness):
  reject ⇒ no stitch row, spool unchanged, `publish-writer` unchanged,
  error `not-a-stitch`, one attempt row, zero verdict/job rows; quarantine
  ⇒ stitch+thread rows hidden (`hidden_at`+`quarantined_at` set), spool
  debited once, verdict+attempt+pending priority job in the same commit
  (kill between publish and post-commit duties still leaves the job),
  error `second-read` reaches the client, retry same `clientMutationId`
  ⇒ `second-read` again with no second row or debit; hold/pass/sample ⇒
  published + verdict + attempt (+ job), quoteless fan-out iff held/
  fail-open/sampled in enforce; unavailable (throwing + hanging fakes) ⇒
  published + `fail-open` job; observe mode ⇒ low-effort reject publishes/record-only while
  quarantine still holds and tier-2 hides stay suggestions (the matrix
  above re-run with mode flipped, F-6);
  retry after success ⇒ moderator called zero times; retry after reject
  with edited text ⇒ re-moderated; over-cap writer ⇒ published, no job,
  call not made, attempt flagged; knotted-under-lock after pass ⇒
  attempt recorded, no verdict row; openThread variants (no thread row on
  reject; hidden thread+stitch on quarantine); second-read lifecycle
  (submit → job → keep ⇒ writer cache row ⇒ republish passes without a
  model call; hide ⇒ category notice, republish re-judges); writer
  deletion ⇒ attempts/verdicts/jobs/cache/review-texts for their stitches
  purged, reject attempts clock-only.
- Worker integration: drain priority order (quarantine > fail-open >
  hold/report > sample), CAS prevents double review under two concurrent
  invocations, time-box stops claiming at the soft deadline with the
  batch ceiling honoured, stale `processing` reclaimed; report-intake
  weight gate (new-only burst ⇒ no job; established ⇒ one job; re-review
  inside 24 h blocked below weight 3, allowed at ≥3); keep ⇒ reports
  `dismissed`, quotes stamped, quarantined stitch published with fan-out,
  verdict linked, job `done`; hide ⇒ `hidden_at` pair, `moderation_actions`
  `hide_stitch` NULL actor + `actor_kind='ai'` + `ai:` reason, audit
  `actorType:"system"`, category bell row, reports `actioned`, threads
  invalidated (06 spy), 2-minute quantisation respected (early verdict
  defers effect); reply-aware deferral (answered low-effort hide ⇒
  `proposed-hide`, still visible; legal hide ⇒ immediate); already-hidden
  ⇒ no model call, reports actioned; refusal ⇒ reports stay `open`,
  queue `refused`; transport failure ×3 ⇒ `dead`, never hidden; budget
  rollup (80% ⇒ exactly one founder email/month; 100% ⇒ routine claims
  stop, quarantine still drains; unset budget ⇒ no mail, stats recorded);
  holds tripwire (>10%/hour fires, below denominator stays silent);
  steward reversal of an AI hide ⇒ visible again, human `unhide_stitch`
  action + audit, queue `reversed`, verdict untouched; owner-only unhide
  still enforced for human hides (negative test); double-run ⇒ identical
  tables.
- Sim: fake-moderator matrix (mash/spam/repeat → `not-a-stitch` with draft
  intact; legal tripwire → `second-read` → settle keep publishes / hide
  notices; derails → hold → keep on settle; sincere-offensive,
  multilingual, L2/dialect, experimental, testimony → pass); queue DTO
  carries fake AI fields; contract must-match rows green on sim arm and
  server-fake arm.
- Eval runner unit tests (no network): jsonl parsing incl. split/
  provisional/opening/simulate fields, tier-1 view derivation from thread
  rows, per-slice/per-model aggregation math on canned verdicts, gate
  exit codes (pooled bound, worst-slice guard, provisional exclusion,
  failure-path 100%), hard refusal without `--spend` or a needed provider
  key, warm-up exclusion and p50/p95 reporting. The live run itself is a
  founder-approved manual step, never a test.
- Playwright (14b suites extended, WP-C/WP-D/WP-F): reject shows the gentle
  line plus second-read offer, words remain editable, spool count
  unchanged; quarantine shows the waiting line and the thread without the
  held stitch; hold publishes with no visible difference; steward queue
  shows AI fields stitch-first, reversal restores the stitch in the thread
  view, attempts view shows metadata only; bell category sentences render;
  safety/privacy pages render the new paragraphs signed-out at 390 px.

## Acceptance criteria

- `npm run check` green with no API key set and `MODERATION_MODE` unset
  (observe is the safe default — a key-free tree can never auto-hide);
  system tests above green incl. double-run idempotency, the failure
  matrix, and the observe/enforce matrix.
- `grep` contracts: `ai` and `@ai-sdk/*` imported only in
  `src/lib/moderation/models.ts`; provider keys read only there, from
  `getEnv()` values handed in (never `process.env` directly elsewhere);
  no writer-id column in `ai-moderation.ts` except
  `moderation_text_cache.writer_id` / `moderation_review_texts.writer_id`
  (moderator-only, cascade-purged — the two stated exceptions); no stitch
  text column except `moderation_review_texts.text`; no stitch text in
  `captureServerError`/`audit` call sites added here (names/codes only,
  prompt/verdict scrub keys present); both error codes in all seven
  exhaustive tables; `moderation-eval` absent from CI workflows and
  `package.json` `check` (manual `tsx` only); worker/login rules: only
  moderator-login code paths write `hidden_at` (grep `UPDATE stitches SET
  hidden_at` outside moderator cores is empty).
- Production ships **observe** until the founder-run gate passes on the
  test split for the configured model ids (pooled sincere false-reject
  ≤1% with worst-slice reporting, troll catch ≥90%, injection ≥90%,
  failure-path 100%, tier-1 p95 < 1.5 s; provisional slices excluded
  until native review) and the result is recorded in DEPLOY.md with its
  prompt version and model ids — only then may `MODERATION_MODE=enforce`
  be set (M8/M12). Zero-retention (or best equivalent) is requested from
  each configured vendor before enforce (M9/M11); observe may run under
  standard retention with the privacy copy stating exactly that.
- `check:migrations` green on the single regenerated baseline;
  `vercel.json` diff is exactly the `ai-review` entry (plus any verified
  `after()` wiring, which touches no schedule).

## Out of scope

Gateway transports (Vercel AI Gateway, OpenRouter, Cloudflare) and any
second transport beside the AI SDK with direct keys (M11; a future
transport trial is a registry/base-URL change that must pass the same
§Eval failure-path, injection, latency, and cache items before it ships);
vendor verdicts from toxicity classifiers (M15: signal to tier 2 at most,
never a verdict — not built now); writer appeals beyond
the second-read path (report path + second read only); re-review campaigns
over historical stitches (the weighted-report gate is the only re-entry);
shadow-holding or visibility waits for outage/fail-open cohorts (M1 admits
quarantine only — fail-open stitches publish and queue, accepted residual
stated in §Privacy copy decisions); per-reporter or per-hand AI actions
(plan 10's dropped `mark_hides` stays dropped — mark abuse still arrives
via the pinned stitch's report, and tier-2 judges stitches, not marks);
multilingual prompt variants (one policy prompt, all languages — the
multilingual slices verify it); training/fine-tuning on verdicts or
reversals (eval-set growth only); refunds of spool for quarantined-then-
hidden stitches (M13.3: counters committed at publish stand, §Tier-2
worker bookkeeping — a refund path is a later plan if stewards ask);
provider account provisioning, ZDR negotiation, console spend-limit
setting, native-speaker review, and the Vercel cron-tier confirmation
(founder steps, §DEPLOY.md); any reads-path change (06 predicates already
honour `hidden_at`; AI fields never enter client payloads); privacy-page
rewording beyond the registry-derived subprocessor/retention/D-47
additions (M14; founder/counsel text, plan 10/16 boundary).
