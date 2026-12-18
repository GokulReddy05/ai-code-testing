# TestingTool — Architecture

> **Revision 2026-12-18: the oracle was removed.** The loop is now a LangGraph agent graph (`backend/engine/src/graph.ts`): analyzer → test_writer → runner → repairer → measure → decide. A failing test is repaired at most twice; a test still failing after that is reported as a **possible bug** (`RepairEvent.outcome = "possible-bug"`). There are no verdicts, votes, `backend/oracle` package or `full`/`no-oracle` eval configs any more: the eval compares `langgraph` with `testpilot`. Sections below that describe the oracle are kept as history only.

## 1. The big picture

A developer gives TestingTool code (pasted, or a Git URL). TestingTool loops:
1. AI writes tests.
2. They run in a Docker sandbox.
3. Every failing test goes to the **oracle**, which decides whether the test or the code is wrong.
4. Coverage is measured.
5. A fixed rule decides whether to go again.

```mermaid
flowchart TD
    IN[Code: paste / Git URL / BugsJS subject] --> AN[Analyze<br/>units, routes, intent]
    AN --> GEN[Generate tests<br/>Gemini, temp 0]
    GEN --> EX[Execute in Docker<br/>--network none]
    EX --> F{Any failing tests?}
    F -- no --> ME[Measure coverage<br/>c8 / nyc]
    F -- yes --> OR[Oracle<br/>intent-aware, 3-vote]
    OR -- test bug --> RE[Repair test<br/>max 2 tries]
    RE --> EX
    OR -- code bug --> BR[Bug report<br/>keep the test]
    OR -- unsure --> UN[Set aside for review]
    BR --> ME
    UN --> ME
    ME --> D{Stop rule?}
    D -- "coverage ≥ 90%<br/>plateau 2 rounds<br/>round/token budget" --> OUT[Result: tests, bugs, StopReason, manifest]
    D -- otherwise --> GEN
```

## 2. Folder layout

| Folder | Role in the loop |
|---|---|
| `backend/core` | Shared types used by every step: `Unit`, `TestCase`, `RoundRecord`, `Verdict`, `StopReason`, `RunManifest` |
| `backend/analyzer` | **Analyze.** Parses JS/TS with the TypeScript compiler API. Finds functions and Express/Koa/Fastify routes. Builds an intent spec from names, types, JSDoc, README and OpenAPI, **without function bodies**. |
| `backend/generator` | **Generate / Repair.** Gemini client, prompt templates, on-disk response cache keyed by hash(prompt + settings). |
| `backend/sandbox` | **Execute / Measure.** Docker runner: installs dependencies, runs tests, collects coverage. The only place user code ever runs. |
| `backend/oracle` | **Oracle.** Classifies failing tests as test bug, code bug or unsure. The research contribution. |
| `backend/engine` | **The loop.** A plain TypeScript state machine. Writes a JSON checkpoint after every step and emits progress events. |
| `backend/api` | Express server for the UI: jobs plus live progress over SSE. Binds to 127.0.0.1 only. |
| `backend/eval` | BugsJS harness, baselines (TestPilot, no-oracle), ablations, metrics, paper tables. |
| `frontend/` | Next.js + Tailwind v4: paste code or Git URL, watch rounds live, see verdicts and the bug report. |

## 3. The loop engine: plain loop + JSON checkpoints

We chose a plain TypeScript loop over LangGraph.js:
- The loop is small and runs in a straight line.
- The checkpoint JSON doubles as the experiment log for the paper.

How it works:
- After every step the engine writes `runs/<id>/checkpoint.json`. It holds the current step, all rounds, tests, verdicts, coverage numbers, and calls and tokens used.
- When the Gemini daily quota runs out, the run stops with `StopReason: quota`. The next day it resumes from the checkpoint.
- Progress events (`step`, `round`, `verdict`, `coverage`, `stop`) go out through an EventEmitter. The API forwards them to the UI over SSE.

## 4. Docker sandbox

| Phase | Network | Install scripts | Limits | Secrets |
|---|---|---|---|---|
| Install (user code) | on | **off** (`npm ci --ignore-scripts`, or `npm install --ignore-scripts` without a lockfile) | non-root user | none |
| Install (BugsJS subject) | on | allowed (known projects at pinned commits) | non-root user | none |
| Run tests | **`--network none`** | n/a | CPU, memory, pids, time limit; read-only root, read-write workspace | none |

There is one image per Node version, because BugsJS projects need older Node versions.

Coverage:
- **nyc** (Istanbul) is used for old-Node subjects (BugsJS).
- **c8** or Vitest's own coverage for modern pasted code.

### Rules learned in the BugsJS trial (Dec 12), implemented in `backend/sandbox`
1. **Workspaces are Docker volumes, never bind-mounted host folders.**
   - Why: npm's renames failed with `EACCES` on a Windows/OneDrive bind mount, and OneDrive would also sync `node_modules`.
   - How: code goes in with `docker cp` and is chowned to `node`. Generated files go in through stdin. Results come out by reading them in a locked container.
2. **Test reports go to a file inside the container, never to stdout.**
   - Why: old Mocha exits before a pipe drains, which cut its JSON off at 64 KB.
3. **Coverage is collected under the subject's Node and reported under Node 22.**
   - Why: nyc 15's reporter uses syntax Node 8 can't parse.
   - The report step only reads data files; no project code runs.

**Code map** (`backend/sandbox/src`):

| File | Role |
|---|---|
| `policy.ts` | All `docker run` security flags; the only place they exist |
| `docker.ts` | Runs Docker without a shell; on timeout it kills the container, not just the CLI |
| `workspace.ts` | Workspace volumes and file transfer |
| `install.ts` | Dependency install, by trust level |
| `run-tests.ts` | `runInSandbox`, `runMocha` |
| `coverage.ts` | nyc collection and the coverage report |

## 4a. Analyzer (`backend/analyzer`)

- Parses each file with the **TypeScript 5.9 compiler API**, installed as `typescript-api`. TypeScript 7, our type checker, is written in Go and has no JS API.
- **It reads code as text and never runs it**, so it doesn't need the sandbox.
- It finds:
  - top-level functions (ESM and CommonJS)
  - `obj.name = function` assignments, such as Express's `proto.handle`
  - public class methods
  - HTTP routes: `app.get("/path", handler)` and the other HTTP methods
- Each `Unit` has two views (types in `backend/core/src/units.ts`):
  - `source`: the full code, JSDoc included. Only the **test writer** sees it.
  - `intent`: signature, JSDoc (summary, `@param`, `@returns`, `@throws`, other tags), plain comments directly above the unit, and the matching README section. **Never the body.** Only the **oracle** sees it.
- A test checks every unit, including the real Express router, to make sure no body line leaks into the intent.

## 4a-2. Generator (`backend/generator`)

The single door to Gemini.

- **API:** `models.generateContent` from `@google/genai` 3.9.0, not the newer Interactions API. In the Interactions API `temperature` is deprecated, and our method depends on it.
- **Settings (fixed, recorded in the manifest):**
  - write-tests: temperature 0, seed 7, 8192 output tokens
  - repair-test: temperature 0, seed 7, 2048 output tokens
- **Structured output:** `responseJsonSchema`. Every reply is validated, with one retry, then `InvalidResponseError`.
- **Cache:** `.cache/llm/<sha256>.json`, keyed by model + prompt + schema + settings + sample. A cached answer costs 0 calls, and that is what makes demos and evaluations replayable.
- **Budget:** a per-run call cap (`BudgetError`) and a daily cap counted in Pacific time (`QuotaError`). Per-minute 429s are retried; per-day 429s become a `quota` stop.
- **Prompts:** `src/prompts/*.ts`. Each file's SHA-256 is in the manifest. The test writer is told to write expectations **from the documented intent, not from the implementation**.
- **Test format:** bodies run inside `async function () {}` with `assert` (Node) and `mod` (the file under test). `assembleTestFile()` turns them into one CommonJS Mocha file that runs on Node 8 and on Node 22.
- **First live call (2026-12-12):**
  - model: `gemini-3.5-flash-lite`
  - cost: 1 call, 815 input + 335 output tokens
  - output: 5 tests for `pricing.js`, run in the sandbox: 4 passed, and 1 failed on the planted bug ("throws RangeError if discount percent is below 0")

## 4a-3. Intent coverage (analyzer + generator + engine)

- `analyzer/src/clauses.ts`: `intentClauses(units)` builds the promise checklist for public, non-private units.
- `analyzer/src/boundaries.ts`: splits range promises into boundary items, using pattern rules.
- **Generator:** the open promises go into the prompt with their ids, and each test returns `checks`.
- **Engine:** `measureIntent()` counts a promise only if a test that ran claims it AND executed a line of that unit. Results go out in `coverage.intent`. With `settings.intentCoverage`, the stop rule requires 100% intent coverage.
- **CLI:** `--no-intent` runs the ablation.

## 4b. Per-test coverage and fault localization

- **Per-test lines:** when coverage is on, the sandbox writes a small ES5 hook to `node_modules/.tt/per-test.js` (nyc excludes `node_modules` by default) and loads it with Mocha's `--require`.
  - The hook wraps Mocha's `Runner.emit`, so it works from Mocha 2.x upward.
  - Before each test it snapshots nyc's in-process `global.__coverage__`; after the test it diffs the snapshot.
  - It writes `/work/.tt-per-test.json`, giving every test's lines from one run.
- **Line status:** the report step also writes `coverage-final.json`. Its `statementMap` and `branchMap` become covered / partial / missed lines for each file.
- **Assertion detail:** Mocha's JSON carries `err.stack`, `err.expected` and `err.actual`. They reach the UI as `TestResult.stack` and `TestResult.assertion`.
- **Localization:** `ochiai()` in `backend/core/src/localize.ts` turns per-test lines plus verdicts into ranked suspicious lines. The engine sends them as the `localization` event (the 12th event).
- **UI:** the workspace editor shows line status in its gutter, and suspicious lines with ◆ rank markers.

## 5. Unit tests and API tests

- **Unit tests** are written in the project's own framework: Mocha for most BugsJS subjects, Vitest for pasted code.
- **API tests** use Supertest against the exported app object, so no real network port is needed. Route docs and OpenAPI specs feed the oracle's intent spec.

## 6. Intent-aware oracle

```mermaid
flowchart LR
    S[Signature, names, JSDoc,<br/>README, OpenAPI<br/>NO function body] --> I[Intent spec]
    I --> P[Predict expected value<br/>from intent only, temp 0]
    T[Failing test + error/diff] --> C
    P --> C[Classify ×3<br/>temp 0.7]
    I --> C
    C --> V{Majority vote}
    V --> TB[test bug]
    V --> CB[code bug]
    V --> U[unsure<br/>incl. 1-1-1 split]
```

Steps:
1. **Blind intent extraction.** The model never sees the implementation, so it can't just accept what the code does now.
2. **Independent expected value.** The model predicts what the result *should* be for the test's input.
3. **Classification, 3 samples with a majority vote.** Each sample returns a verdict, a confidence score and evidence.

### 6a. As built (`backend/oracle` + the engine's oracle step)

- **`Oracle.judge(case)`** makes 1 prediction call (`predict-expected`, temperature 0), then 3 vote calls (`oracle-vote`, temperature 0.7).
  - Each vote gets its own seed (7, 8, 9).
  - Every call goes through `Generator.ask()`, so it is cached, budgeted and recorded in the manifest.
  - Cost: 4 calls per failing test, and 0 on a re-run.
- **Blindness is tested:** no prompt contains `unit.source`. The oracle sees only `unit.intent`, the documented promises, the test and the failure.
- **Engine oracle step**, run once per newly failing test:
  - **code bug** → state `reported`. The test stays in the suite as the bug report and is never repaired.
  - **test bug** → repaired with the `repair-test` prompt, then re-run in the same round. At most 2 repairs; still failing after that → `dropped` (`repair-failed`). A repaired test is not judged again.
  - **unsure** → state `set-aside`: it is no longer run.
- **Modes** (recorded in `manifest.oracle.mode`):
  - `judge`: the full tool
  - `repair-all`: `--no-oracle`, `settings.oracle = false`; the baseline for RQ3. Each repair event keeps the test before and after.
  - `record`: no judge given; failures are only recorded
- **Checkpoint:** each test stores its `verdict`, its full `judgement` (prediction and all 3 reasons, for the paper), its `repairs` count and its `lastFailure`. A quota stop in the middle of judging resumes without judging a test twice.

**Known threat:** the prediction sees the test's code, which contains the test's own expected value, and that can pull the prediction toward the test.

## 7. Reproducibility: RunManifest

Every run writes `runs/<id>/manifest.json` with:
- the model id and SDK version
- temperature, topP, topK, maxOutputTokens and seed (if supported)
- prompt template hashes
- the stop-rule values
- the Docker image digests
- the date
- our git commit

The paper's settings table is generated from these manifests.

## 8. Event contract (`backend/core/src/events.ts`)

The engine, the API and the UI all use one set of TypeScript event types.

There are 11 events:
- `run.started`
- `step.started` / `step.finished`
- `tests.generated` / `tests.executed`
- `verdict` (with all 3 votes, plus intent, expected and actual)
- `repair`
- `coverage`
- `budget`
- `run.stopped` (with its `StopReason`)
- `run.failed`

Every event carries `runId`, `seq` and `at`. Over SSE, each event is one JSON message.

The UI reads events from one of two sources, picked by `NEXT_PUBLIC_DATA=mock|api`:
- **mock:** replays `frontend/fixtures/sample-run.json`, a recorded list of these same events. The UI build and the Playwright tests use this.
- **api:** the real SSE stream.

Both sources share one interface, so switching is one setting.

## 9. Build order

| Dates | Step |
|---|---|
| Dec 12 | repo setup, CLAUDE.md, `.claude/`, docs, UI design (`docs/UI-DESIGN.md`), event contract |
| Dec 13–14 | BugsJS trial in Docker (first version of the sandbox) |
| Dec 15–17 | UI on fake data: 3 screens, Playwright tests |
| Dec 18–20 | analyzer, generator + cache + manifest, execute + coverage, stop rules, engine, API (SSE); UI switches to the real API |
| Dec 21–22 | oracle, repair or report branch, API tests |
| Dec 23 | BugsJS harness + trial run (5 bugs) |
| Dec 24–30 | full evaluation, baselines, ablations |
| Dec 31 | results tables, freeze, paper outline |
