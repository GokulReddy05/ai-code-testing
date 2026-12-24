# TestingTool

Paste any JavaScript or TypeScript file, or point TestingTool at a file in any GitHub repo. It tells you **whether your code works under different conditions**: normal inputs, edge cases, wrong types and errors, one test per condition, grouped by function ("`applyDiscount` works in 5 of 6 conditions").

An AI model writes the tests, and they run in Docker. The tool keeps going round after round until most of the code is tested. The loop is a **LangGraph multi-agent graph**. When a test fails, a Repairer agent tries to fix the test, at most twice. A test that still fails after that is reported as **doesn't work: a possible bug in your code**.

![Run results: one sentence answer, the counts, and every test with its result](docs/screenshots/3-results.png)

## Why

AI models can write unit tests, but they write them once and many are wrong. Tools such as TestPilot (Schäfer et al., IEEE TSE 2024) make one pass and **delete every failing test**. TestingTool adds two things:
- **Rounds:** it keeps testing, aiming each new round at the lines and branches that are still untested.
- **A repair step:** failing tests are fixed instead of thrown away, and the ones that can't be fixed are reported as possible bugs.

## How it works: the agent graph

```mermaid
graph LR
  START((start)) --> analyzer
  analyzer --> test_writer --> runner --> repairer --> measure --> decide
  decide -- "keep going" --> analyzer
  decide -- "a stop rule holds" --> END((end))
```

| Agent | What it does |
|---|---|
| **analyzer** | Finds every function and HTTP route, and what its docs, names and types promise. |
| **test_writer** | The AI (Gemini) writes unit tests for functions and API tests for routes. From round 2 on, it targets the code that is still untested. |
| **runner** | Runs the tests in Docker: no network, no secrets, and limits on CPU, memory and time. Measures line and branch coverage. |
| **repairer** | Fixes each failing test (at most 2 tries) and re-runs it. A test still failing after that is kept and reported as a possible bug, but only if it actually checked the code: a test that crashed by itself (for example by calling a function that doesn't exist) never tested anything, so it is removed as broken. This is a plain rule on the error's stack trace (`backend/engine/src/failure-kind.ts`), not an AI judgement. |
| **measure** | Records the coverage and which documented promises have a test. |
| **decide** | Stops when 90% of lines and branches are tested, when coverage gains under 1 point for 2 rounds, after 6 rounds, or when the call budget runs out. Otherwise it starts another round. |

For files in a GitHub repo that import a database, a mail service or another package that needs the outside world, the test writer can replace those imports with fakes, so the file's own logic still gets tested without a network.

The graph is built with LangGraph.js (`backend/engine/src/graph.ts`). The run state is saved after every step, so a run stopped by the daily AI quota resumes the next day at the agent it stopped in.

| | TestPilot (baseline) | TestingTool |
|---|---|---|
| Rounds | one pass | an agent graph that loops until 90% coverage, a plateau, or 6 rounds |
| Test kinds | unit | unit and API (HTTP routes) |
| Failing tests | retried once, then deleted | fixed up to 2 times; still failing → reported as a possible bug (broken tests removed) |
| Running code | on the host | Docker only, no network, no secrets |
| Interface | research script | web app: paste code or a GitHub link |

## Screens

| Home | New test run |
|---|---|
| ![Home](docs/screenshots/1-home.png) | ![New test run](docs/screenshots/2-new-run.png) |

| A test expanded | Possible bugs |
|---|---|
| ![A test expanded](docs/screenshots/4-test-expanded.png) | ![Possible bugs](docs/screenshots/5-bug-checks.png) |

## Run it

**You need:** Node.js 22 or newer, Docker Desktop (running), and a free Gemini API key from Google AI Studio.

```sh
npm install
# put your key in a .env file at the repository root:  GEMINI_API_KEY=...
npm run api                                   # the API on http://127.0.0.1:4000 (this machine only)
NEXT_PUBLIC_DATA=api npm run dev:web          # the web app on http://localhost:3000
```

Without `NEXT_PUBLIC_DATA=api`, the web app replays a built-in, hand-written example run and needs no key or Docker. The screenshots on this page show that example.

From the terminal instead:

```sh
npm run tt -- examples/pricing.js             # test one file
npm run tt -- --dir path/to/project --file lib/index.js
```

Every AI answer is cached in `.cache/llm`, so running the same thing again costs no calls. The free tier allows about 400 calls a day. The tool stops before that, and the run can be resumed.

## Evaluation

TestingTool is evaluated on **BugsJS**, a benchmark of real bugs from JavaScript projects. It uses 13 of the 27 bugs of the Express web framework, a subset limited by the free AI quota. For each bug, the tool tests the buggy version. A test truly catches the bug if it fails on the buggy version and passes on the developers' fixed version. Each version is run 3 times to rule out flaky tests.

```sh
npm run eval -- --project express --bugs 1-13 --config langgraph   # TestingTool
npm run eval -- --project express --bugs 1-13 --config testpilot   # the baseline, same model and call budget
npm run eval:report                                                 # tables in backend/eval/results/report/
```

| Question | Measured as |
|---|---|
| RQ1 Coverage | line and branch coverage per bug, TestingTool vs TestPilot on the same bugs |
| RQ2 Bugs found | bugs revealed (some version of a test fails on buggy, passes on fixed) and reported as possible bugs; false reports (possible bugs that are not the real bug) |
| RQ3 Bugs hidden | bug-revealing tests that a repair turned into tests that pass on the buggy code |
| RQ4 Cost | AI requests and tokens per bug, and why each run stopped |

### Results (Express bugs 1–13, `gemini-3.5-flash-lite`)

> Run of 2026-12-24, with the rule that a repair may not change the input a test uses. The run before that rule (commit `bd8385c`) gave 93.8% of lines, 81.4% of branches and 19 false reports, so the rule did not improve these numbers. The evaluation uses unit tests only.

| | TestingTool | TestPilot |
|---|---|---|
| Line coverage (95% CI) | **93.2%** [89.4, 96.5] | 66.9% [61.4, 72.2] |
| Branch coverage (95% CI) | **79.5%** [73.7, 84.9] | 48.1% [41.4, 56.3] |
| Bugs revealed by a test | 0 of 13 | 1 of 13 (bug 3) |
| Bugs reported to the user | 0 | 0 (it deletes failing tests) |
| False reports | 21 | none possible |
| AI requests per bug | **16.5** | 51.8 |
| Input tokens per bug (estimate) | ~104k | **~24k** |

- **Coverage is clearly higher:** on all 13 bugs, by 26.3 points for lines and 31.4 for branches on average. It comes from the rounds: 47.8% of lines after round 1, 87.0% after round 3, 93.2% at the end.
- **Higher coverage did not find the bugs.** TestingTool's tests revealed none of the 13, and all 21 of its "possible bug" reports were wrong tests. TestPilot's retry wrote one test that revealed bug 3, then deleted it because it failed. A difference of one bug is not statistically meaningful (McNemar p = 1.0).
- **Bugs hidden by repairs could not be measured here**, because TestingTool wrote no bug-revealing test for a repair to hide. It did happen before the new rule: in a real run on `examples/pricing.js`, the repairer changed a correct test for a discount of -1 to use 101 instead, and the planted bug went unreported. It is reported now. A repair can still change the expected result; the web app marks those tests "Check this".
- **Cost is mixed:** about a third of the requests, but about four times the input tokens, because each request carries the whole source file.

So a "possible bug" is a hint to check, and "all tests passed" does not prove the code is correct. The full tables are in [`backend/eval/results/report/express.md`](backend/eval/results/report/express.md).

## Project layout

```
frontend/          the web app (Next.js, Tailwind)
backend/core       shared types and the event contract
backend/analyzer   finds functions, routes and what their docs promise
backend/generator  the Gemini client, prompts and answer cache
backend/sandbox    the Docker runner and coverage
backend/engine     the LangGraph agent graph, with checkpoints
backend/api        the HTTP API for the web app
backend/eval       the BugsJS harness, the TestPilot baseline, metrics
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/UI-DESIGN.md](docs/UI-DESIGN.md).

## Tests

```sh
npm test            # unit tests of every package
npm run typecheck
npm run test:e2e    # browser tests of the web app (built-in example data, no key needed)
```
