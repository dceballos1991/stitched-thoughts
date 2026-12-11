# Stitched Thoughts — rules for every agent

Read first: `docs/CONCEPT.md` (product rules + vocabulary), `docs/DESIGN.md` (look), this file.
Next.js 16 App Router: it differs from your training data; check `node_modules/next/dist/docs/` before using an API you're unsure of.

## Layout of src/
- `domain/` pure types and rules (no React). Stays forever.
- `data/` the `StitchedClient` interface + React provider/hooks. The UI talks ONLY to this. Stays.
- `ui/` the design system: themed wrappers around **UI SDK** (`@ui-sdk/react/<component>`). Only `src/ui` may import `@ui-sdk/*`. Stays.
- `features/<name>/` product screens and pieces, built only from `@/ui`, `@/data`, `@/domain`. Stays.
- `sim/` **FAKE — will be deleted.** In-memory client, seed content, fake login, fake other users, the simulator panel.
  Nothing outside `src/sim` imports it except `src/app/providers.tsx`. Deleting `src/sim` + that wiring must leave no dead code elsewhere.
  Never put "if simulated" branches in features.
- `app/` thin routes that compose features.

## Design system rules (enforced: `npm run check:tokens`, eslint)
- Only tokens from `src/styles/tokens.css` (Tailwind's defaults are removed: `bg-neutral-*`, `text-sm`, `rounded-lg` do not exist).
  Use `text-ui`, `text-meta`, `text-piece`, `bg-paper-raised`, `border-rule`, `rounded-xs`, `shadow-sheet`, `duration-calm`, `ease-ink`, etc.
- No hex/oklch/rgb, no arbitrary values (`w-[13px]`), no inline `style={{}}`. Need a new value? Add a token in tokens.css and say so in your report.
- Every interactive or overlay element comes from `@/ui`. If `@/ui` lacks it, add a themed wrapper there over the UI SDK component — never hand-roll `role="dialog"` etc.
- UI SDK docs: `node_modules/@ui-sdk/react/docs/llms.txt` (index) then only the pages you need, e.g. `docs/components/tabs.md`.
  Agent skill: `node_modules/@ui-sdk/core/skills/ui-sdk/SKILL.md`. Style parts by `data-slot` and state attributes (`data-open`, `data-selected`…).
- Use the vocabulary from CONCEPT.md exactly in copy. No exclamation marks.

## Working
- `npm run check` = typecheck + lint + tokens + tests. It must pass before you finish.
- Tests: vitest + Testing Library, colocated `*.test.ts(x)`. Run with `npm test` (already capped at 2 workers).
- At most ONE dev server; stop it before you finish. Never run `npm run build` while a dev server is up.
- Stay inside the files your brief names. Commit your work with a clear message when done (do not push).
- Finish with a short report: what you built, commands run + exit codes, anything you couldn't do, any token you added.
