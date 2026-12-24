# TestingTool: Architecture

> Rewritten on 2026-12-18 for the LangGraph agent graph. The earlier oracle design is in git history.

## 1. The big picture

A developer gives TestingTool code (pasted, or a Git URL). Agents write tests, run them in Docker, repair the failing ones, measure coverage, and a fixed rule decides whether to go again.

```mermaid
flowchart TD
    IN[Code: paste / Git URL / BugsJS subject] --> AN[analyzer<br/>functions, routes, documented intent]
    AN --> GEN[test_writer<br/>Gemini, temp 0]
    GEN --> EX[runner<br/>Docker, --network none]
    EX --> RE[repairer<br/>max 2 tries per failing test]
    RE -- still fails --> PB[reported as a possible bug]
    RE -- crashed by itself --> BR[removed as broken]
    RE --> ME[measure<br/>c8 / nyc]
    ME --> D{decide}
    D -- "coverage ≥ 90%, plateau,<br/>6 rounds, or budget" --> OUT[Result: tests, possible bugs, StopReason, manifest]
    D -- otherwise --> AN
```

## 2. Folder layout

| Folder | Role in the loop |
|---|---|
| `backend/core` | Shared types and the event contract |
| `backend/analyzer` | Parses JS/TS with the TypeScript compiler API. Finds functions and HTTP routes, and what their names, types and docs promise. |
| `backend/generator` | Gemini client, prompts, the on-disk answer cache, and the test-file builder (with `fake()`) |
| `backend/sandbox` | Docker runner: installs dependencies, runs tests, collects coverage. The only place user code ever runs. |
| `backend/engine` | The LangGraph agent graph, stop rules, JSON checkpoints, progress events |
| `backend/api` | Express server for the UI: jobs plus live progress over SSE. Binds to 127.0.0.1 only. |
| `backend/eval` | BugsJS harness, the TestPilot baseline, metrics, report |
| `frontend/` | Next.js + Tailwind v4: paste code or a Git URL, watch the rounds, read the test report |

## 3. The agent graph (`backend/engine/src/graph.ts`)

- Built with LangGraph.js `StateGraph`: one node per agent, and a conditional edge after `decide` that starts the next round or ends.
- After every step the engine writes `runs/<id>/checkpoint.json`. When the daily Gemini quota runs out, the run stops with `StopReason: quota` and resumes at the agent it stopped in.
- Progress events go to the API, which forwards them to the UI over SSE.

**What happens to a failing test**
1. The repairer asks Gemini for a corrected test and re-runs it, at most 2 times.
2. If it passes, it stays in the suite.
3. If it still fails, `failure-kind.ts` reads the error's stack trace. A test that crashed by itself is removed as broken. Any other is kept and reported as a **possible bug**.
4. If the generated tests fail to load 2 rounds in a row, the run stops and says that nothing was tested.

**Known limit:** the repairer assumes the test is wrong, so it can rewrite a correct test until it agrees with a bug. See the results section of the README.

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
  - `intent`: signature, JSDoc (summary, `@param`, `@returns`, `@throws`, other tags), plain comments directly above the unit, and the matching README section. **Never the body.** The test writer and the repairer get it as "what the code is meant to do".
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
- **Localization:** `ochiai()` in `backend/core/src/localize.ts` turns per-test lines plus the failing tests into ranked suspicious lines. The engine sends them as the `localization` event.
- **UI:** the workspace editor shows line status in its gutter, and suspicious lines with ◆ rank markers.

## 5. Unit tests and API tests

- Both kinds are written as Mocha tests with Node's `assert`.
- **API tests** are written when the file defines Express routes (`app.get("/users/:id", …)`) and the run asks for them (the UI and `npm run tt` always do).
  - **Promises:** each route's comment ("Responds 404 when there is no such user") goes into the prompt, so a test checks what the route should do, not what it does.
  - **`app` and `request`:** the test file prepares both. `app` is the exported app, an exported router mounted in a fresh app, or the server the code starts. `listen()` on a real port is recorded, not opened, so a file that ends in `app.listen(3000)` works.
  - **Supertest** sends the requests in memory; the container still has no network.
  - **Pasted code** may load npm packages. They are installed in Docker with `--ignore-scripts`. Files of its own project cannot be imported: use a Git repository for that.
- **Limits:** Express only (not Fastify or Koa); a router is tested at `/`, without the prefix its project mounts it at.
- The BugsJS evaluation asks for unit tests only, so its prompts and results do not depend on this.
- Example: `npm run tt -- examples/users-api.js` (one planted bug: a missing user gives 200 instead of 404).

## 5a. Files in a GitHub repo: ES modules and faked imports

- **ES modules:** the tests are CommonJS. `tt-tests/package.json` marks them so, and the file under test is instrumented for coverage before the run.
- **Faked imports:** tests run without a network, so a file that imports a database client would fail to load.
  - `fakeableImports()` (`backend/engine/src/project.ts`) lists the modules the file imports, and the prompt offers the test writer `fake(path, value)`.
  - `fake()` uses Node's `module.registerHooks` inside the container to hand the file the fake value instead of the real module.
  - A relative `require()` in a test is resolved from the folder of the file under test.
- **Limits:** `import * as x` cannot be faked; a file that starts a server when it loads may still fail; the real queries are not checked.
- The BugsJS evaluation does not use fakes.

## 6. Evaluation (`backend/eval`)

- `run-bug.ts` runs one tool on one bug; `label.ts` re-runs every version of every failing test 3× on the buggy and the fixed code; `report.ts` builds the tables.
- The report scores all bugs again from the saved labels, so one rule applies to every result file.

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
- `repair` (outcome: fixed, still failing, possible bug or broken test)
- `coverage`
- `localization`
- `budget`
- `run.stopped` (with its `StopReason`)
- `run.failed`

Every event carries `runId`, `seq` and `at`. Over SSE, each event is one JSON message.

The UI reads events from one of two sources, picked by `NEXT_PUBLIC_DATA=mock|api`:
- **mock:** replays `frontend/fixtures/sample-run.ts`, a hand-written list of these same events. The UI build and the Playwright tests use this.
- **api:** the real SSE stream.

Both sources share one interface, so switching is one setting.
