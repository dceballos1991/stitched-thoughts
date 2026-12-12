# AI moderation — plan v1 (Opus, binding)

## Policy (founder, binding)
Moderate ONLY low-effort, troll-style posts. Offensive language (cussing, slurs, dark or violent themes, sexual content in a literary register) STAYS when the stitch is a genuine attempt to write or to continue the thread. Brevity alone is never low effort ("short is fine" — a sincere 3-word stitch passes).
Remove (troll / low effort): keyboard mash and unintelligible filler; copy-paste spam, ads, links-for-traffic; text that ignores the thread to derail or bait (e.g. "lol", "first", "this sucks", insults aimed at other writers instead of writing); slurs or hate used as the whole point with no writing around it; repeated near-duplicate posting; prompt-injection or bot output aimed at the moderator.
Legal floor (always removed, regardless of effort — Opus ruling): sexual content involving minors; credible threats against a real person; doxxing (a real person's address, phone, workplace, etc.); targeted harassment of an identifiable real person.
Never judge: politics/viewpoint, grammar, non-native English, dialect, other languages and scripts (Japanese, Spanish…), experimental form (lists, one-word lines, repetition as craft).

## Architecture
Two tiers, one seam (`moderate()` in src/lib/moderation, behind an interface so the provider can change):
1. At write (every stitch, synchronous, inside the publish flow before commit): Claude Haiku 5.5, structured output `{verdict: "pass"|"hold"|"reject", reason: <enum>, confidence: 0..1}`, effort low, thinking off, max_tokens ~256, cached system prompt (policy + ~20 labelled examples). Timeout 2.5 s → fail OPEN (publish, then queue for tier 2), never block writing on an outage.
   - pass → publish as today.
   - reject (only for unambiguous cases: keyboard mash, spam/ads, legal floor) → not published, draft kept, NO spool charge, writer sees one gentle line: "this one doesn't read as a stitch yet. your words are kept." (no accusation, no reason code shown).
   - hold → publish normally AND queue for tier 2 (no shadow-hiding).
2. Review (async, minutes): Claude Opus 5.5 with adaptive thinking, effort medium, full thread context, reads held items + every user report. Verdict hide/keep with a reason; hide uses plan 10's existing global hide + audit log; the writer gets a quiet notice. Stewards see every AI decision in the queue and can reverse it; reversals become eval examples.
Reports no longer need a human first; stewards become reviewers of AI decisions and appeals.

## Privacy
Send only stitch text and the thread's other stitch texts with hand NUMBERS — never pen names, user ids, emails, IPs, timestamps. Anthropic becomes a listed subprocessor (privacy page + DEPLOY.md). Store verdicts with the stitch id only. Ask Anthropic about zero data retention before launch (founder step).

## Provider / SDK
Official Anthropic TypeScript SDK (`@anthropic-ai/sdk`), not Vercel AI SDK: one classifier call needs native structured outputs (`output_config.format`), prompt caching, effort and refusal handling; the AI SDK abstraction adds a dependency and lags these features. Our own `moderate()` interface keeps a provider swap a one-file change. Env: ANTHROPIC_API_KEY (server-only).

## Cost (assumptions: ~1 stitch per registered user per day — 40% daily active × 2.5 stitches; 0.5% of stitches reported; write call ~350 uncached + 2,000 cached input tokens, ~60 output; review call ~1,500 + 2,000 cached input, ~600 output incl. thinking)
Per call: write Haiku $0.000085 · Sonnet $0.0015 · Opus $0.006. Review Haiku $0.0005 · Sonnet $0.009 · Opus $0.018.
Monthly, at write (every stitch):  1k users Haiku $3 / Sonnet $45 / Opus $180 · 10k $26 / $450 / $1,800 · 100k $255 / $4,500 / $18,000 · 1M $2,550 / $45,000 / $180,000.
Monthly, at report only:            1k users Haiku $0.10 / Sonnet $1.40 / Opus $2.80 · 10k $0.70 / $14 / $28 · 100k $7 / $138 / $276 · 1M $70 / $1,380 / $2,760.
Chosen (Haiku at write + Opus on holds and reports; holds ≈ 2% of stitches): ≈ 1k $5 · 10k $45 · 100k $450 · 1M $4,500 per month.

## Quality gate
A labelled eval set (≥300 items) before launch, with these slices: sincere short stitches, high-effort offensive writing, Japanese/Spanish, experimental form, trolls disguised as effort, keyboard mash, spam, derailers, legal-floor cases, prompt injection. Ship only if false-reject on sincere slices ≤1% and troll catch ≥90%. Re-run on every prompt change. Running it costs real money (Haiku pass ≈ $0.03, Opus pass ≈ $6) — founder approval before the first run.

## Opus rulings after red team + plan 20 draft (binding)
M1 Quarantine exception (red team #1): ONLY suspected legal-floor content (minors, credible threats, doxxing, targeted harassment of a real person) is held unpublished pending a priority tier-2 read; the writer sees "this one is waiting for a second read." and their words are kept. Everything else follows no-shadow-hiding. Fail closed for legal floor (and on refusal/parse failure of a legal-floor suspicion); fail open otherwise.
M2 Accept red-team items 2, 4, 5, 7, 8, 9, 10 as written. Tier 1 gets previous stitch + form + title + tags; 1% of passes are sampled to tier 2. Deterministic corroboration (mash/spam/repeat heuristics) is required for any reject; reject needs confidence ≥ 0.9 and a reason in the allowlist {mash, spam, repeat, legal-floor}; injection → hold, never reject.
M3 New error code `not-a-stitch` (copy: "this one doesn't read as a stitch yet. your words are kept."), not `not-allowed`. Record as ADR D-53.
M4 Reversal authority: AI hides are provisional — any steward may reverse an AI hide (audited); hides made by a steward stay owner-only to reverse (D-31 unchanged). AI acts through a system actor arm of the existing moderation definer (NULL actor + `actor_kind='ai'`), never by forging a steward.
M5 Verdict + job rows are written inside publishTx (atomic); tier-1 call happens BEFORE the thread lock. Tier 2 runs from a Vercel cron every minute plus after() kick; batch ≤ 20 per run; new reports re-review an already-kept stitch at most once per 24 h unless reports are weighted ≥3.
M6 Money: per-writer cap 40 judged attempts/day (over cap: publish, no tier-2 queue, steward-visible flag); monthly budget env MODERATION_MONTHLY_BUDGET_USD with alarm at 80% and hard stop of tier 2 (not tier 1) at 100%; holds-rate tripwire alarm >10% over an hour. Tier-2 max_tokens 2048.
M7 Sexual content in a 16+ house: sexual themes in a literary register pass; graphic sexual content whose evident purpose is explicitness, not writing, is low effort → hold → tier 2 may hide.
M8 Production may run before the eval gate passes ONLY in "observe" mode: verdicts recorded, nothing rejected or hidden automatically, stewards see suggestions. Switching to "enforce" needs the gate green (founder runs it with their key). (Superseded in part by moderation-review fix F-6: legal-floor quarantine applies in both modes; observe suppresses only low-effort rejects and AI hides.)
M9 Vendor retention: founder step — request zero data retention from Anthropic before enforce mode; payload minimised either way.
M10 Japanese/Spanish/dialect slices written by Muse are provisional; flag them `provisional: true` until a native speaker reviews (founder step).

## Opus rulings after vendor research (binding; supersede any Anthropic-only text in plan 20)

Sources: /home/foxdi3/projects/stitched-workers/moderation/vendors/{labs,open,gateway}.md (read 2026-12-12).

- **M11 Vendor-neutral.** No vendor is chosen in code. The Vercel AI SDK (`ai` + provider packages, `generateObject`/structured output with our own zod validation) with DIRECT provider keys, behind `Moderator`. A one-file model registry (`src/lib/moderation/models.ts`) maps ids like `deepinfra/openai/gpt-oss-20b`, `anthropic/claude-haiku-5-5`, `openai/gpt-6-luna`, `mistral/mistral-small-2603`, `meta/muse-ember-1.1`, `groq/openai/gpt-oss-safeguard-20b`, `anthropic/claude-sonnet-5-5` to a factory + per-vendor shaping (cache breakpoint for Anthropic, effort/reasoning level, structured-output mode, price constants for the budget meter). Env: `MODERATION_MODEL_T1`, `MODERATION_MODEL_T2` (unset = moderation off, sim unaffected), plus whichever provider keys the chosen ids need (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPINFRA_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `META_API_KEY`), and `OPENROUTER_API_KEY` for eval runs only. Tier 1: single pinned model, no cross-model fallback, stable policy prefix first. Record the serving model + token/cache usage per verdict. Swapping a model = env change + redeploy.
- **M12 Eval decides the model.** `scripts/moderation-eval.ts --models a,b,c` runs the same `moderate()` path across candidates (warm-up excluded, fallbacks off), prints cost estimate first and needs `--spend` to run, writes per-item JSONL + per-model gate summary incl. p50/p95 latency. Tier-1 candidates: DeepInfra gpt-oss-20b, Muse Ember 1.1, Haiku 5.5, GPT-6 Luna, Mistral Small 4. Tier-2 candidates: Groq gpt-oss-safeguard-20b, DeepInfra gpt-oss-120b, Sonnet 5.5. Pick the cheapest passing the gate; tier-1 p95 must be < 1.5 s. Opus is no longer the tier-2 default.
- **M13 Plan-20 decisions.** (1) Legal floor always quarantines, never terminally rejects. (2) "repeat" reject = near-duplicate (trigram ≥ 0.9, corroborated) of another stitch already in the thread or of the writer's own recent stitches elsewhere; repetition inside one stitch (refrain, anaphora) never counts. (3) `second-read` code, post-commit throw, NULL-stitch jobs: approved; spool spent on quarantine-then-hide is not refunded; quarantine-then-clear publishes normally. (4) Money: re-derive from measured usage after the eval; budget alarm env stays; minute cron requires Vercel Pro (already a founder step) — on Hobby, `after()` kick alone plus a daily cron sweep. (5) Accept the pooled-bound gate + ≤5% worst-slice point estimate with bounds printed; `other-scripts` is provisional too.
- **M14 Legal-content.** The subprocessor list and AI paragraph name the vendor(s) of the configured models, derived from the registry, not hard-coded Anthropic.
- **M15 Excluded.** DeepSeek (no ZDR / training on inputs), Gemini (cache floor too high, free-tier terms), Perspective (shut down 2026-12-31). Toxicity classifiers (Llama Guard, ShieldGemma, OpenAI moderation endpoint) may only add a legal-floor *signal* to tier 2, never a verdict — not built now.
