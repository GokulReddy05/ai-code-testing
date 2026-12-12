# TestingTool

TestingTool recursively generates unit and API tests for pasted code or a Git repo, round after round, until a fixed stop rule ends the loop.
Its research contribution is an **intent-aware oracle**: when an AI-written test fails, it decides whether the **test** is wrong (repair it) or the **code** is wrong (report a bug, keep the test), using intent extracted *without* seeing the function body.
Evaluated on real bugs from BugsJS (later BugsInPy) against TestPilot and a no-oracle loop. This is a research-paper project; deadline for system + evaluation is **2026-12-31**.

> "TestPilot" is our **baseline**, never our tool's name.

Full plan: `~/.claude/plans/im-planning-a-project-nested-kurzweil-of-690793ab-66b3-4925-8e84-30d7063c45f5.md`.
Details: `docs/ARCHITECTURE.md`, `docs/RESEARCH.md`.

## How to work with the user (mandatory)

The user is **learning while building**. Before writing any code or creating any file:

1. **Why** — why this step exists and how it serves the recursive loop or the oracle.
2. **Under the hood** — how the library/mechanism actually works.
3. **Analogy** — a plain everyday comparison.

Only then write it, and afterwards say in plain words what changed.

- **Ask before every change.** One step at a time. Commit only after the user says "yes".
- Tie every step back to the flow: input → analyze → AI writes tests → run in Docker → oracle → coverage → loop or stop. Avoid unexplained jargon.

## Hard rules

- **User code runs only inside Docker, via `backend/sandbox`. Never on the host.**
  - Pasted code / Git URLs: `npm ci --ignore-scripts` (or `npm install --ignore-scripts` with no lockfile). Install scripts never run.
  - Install scripts are allowed only for BugsJS subjects, still inside Docker.
  - Test runs use `--network none`, CPU/memory/pids/time limits, and receive **no secrets**.
- **Never read or commit `.env`.** The Gemini key lives only in the API/engine process.
- Folder layout: `frontend/` for the UI, `backend/<name>` for everything else. No `apps/` or `packages/`.
- UI work uses the **frontend-design** skill and follows `docs/UI-DESIGN.md` (tokens, wireframes, principles). Change the design doc first, then the code.
- UI is styled with Tailwind v4 `@theme` tokens and utilities, not hand-written CSS.
- UI is tested with **Playwright** (`frontend/e2e/`) against mock data, which uses no Gemini quota.
- Engine, API and UI share the event contract in `backend/core/src/events.ts`. Change the contract there, never ad hoc.
- The loop never stops because the AI "feels done" — only by the stop rules below.

## Architecture map

```
frontend/          Next.js + Tailwind v4 (paste code / Git URL, live rounds, verdicts)
backend/core       shared types: Unit, TestCase, RoundRecord, Verdict, StopReason, RunManifest
backend/analyzer   TS compiler API: functions, routes, intent (no function bodies)
backend/generator  Gemini client, prompts, on-disk response cache
backend/sandbox    Docker runner: install, run tests, coverage (c8 / nyc)
backend/oracle     intent-aware failing-test classifier  ← research contribution
backend/engine     plain TS loop + JSON checkpoints (runs/<id>/checkpoint.json)
backend/api        Express + SSE, binds 127.0.0.1 only
backend/eval       BugsJS harness, baselines, metrics → backend/eval/results/
```

## Loop and stop rules

analyze → generate → execute (Docker) → oracle on failures (test bug → repair ≤2×; code bug → report; unsure → set aside) → measure → decide.

Stop when any holds (recorded as `StopReason`):
- line **and** branch coverage ≥ 90%
- plateau: < 1 point gain for 2 rounds in a row
- round limit (6) or call/token budget reached

## Model settings (recorded in every RunManifest)

| Call | Temperature | Samples |
|---|---|---|
| generation, repair, intent extraction, expected-value prediction | 0 | 1 |
| oracle classification | 0.7 | 3, majority vote (1-1-1 → unsure) |

Model: Gemini Flash-Lite on the free tier, via `models.generateContent` (it keeps `temperature`). Currently `gemini-3.5-flash-lite`, picked automatically unless `GEMINI_MODEL` is set. Every LLM response is cached; re-runs cost 0 calls.

## Commands

- `npm test`: all workspace tests (Vitest)
- `npm run typecheck`: TypeScript across workspaces
- `npm run dev:web`: the UI at http://localhost:3000 (mock data by default; `NEXT_PUBLIC_DATA=api` for the real API)
- `TT_LIVE=1 npx vitest run src/generator.live.test.ts` in `backend/generator`: one real Gemini call (cached afterwards), and its tests run in Docker
- `npm run test:e2e`: Playwright UI tests on a production build, desktop + phone, mock data
- `TT_SLOW=1 npx vitest run` in `backend/sandbox`: also runs the Express bug 1 end-to-end check (~2 min)
- `npm run eval -- --project express`: BugsJS evaluation (see `/run-eval`; available once `backend/eval` exists)
