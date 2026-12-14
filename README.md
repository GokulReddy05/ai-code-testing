# TestingTool

TestingTool writes tests for JavaScript and TypeScript code with an AI model, runs them safely in Docker, and keeps going in rounds until most of the code is tested. When a test fails, it decides whether the **code has a bug** or the **AI wrote a wrong test**: real bugs are reported, wrong tests are fixed.

![Run results: one sentence answer, the counts, and every test with its result](docs/screenshots/3-results.png)

## Why

AI models can write unit tests, but many of their tests are wrong: they guess the wrong expected value. Existing tools such as TestPilot (Schäfer et al., IEEE TSE 2024) handle that by **deleting every failing test**, which also deletes the tests that found real bugs. TestPilot's authors name the missing piece in their future work: telling useful failing tests apart from useless ones. TestingTool adds that step.

## How it works

1. **Read the code.** Find every function and HTTP route, and what its docs, names and types promise.
2. **Write tests.** The AI writes unit tests for functions and API tests for routes.
3. **Run them in a sandbox.** Code runs only inside a Docker container with no network, no secrets, and CPU, memory and time limits.
4. **Check every failure (the bug check).** From the documentation alone, never the function's code, the AI predicts the right outcome, then three independent checks vote: *bug in your code*, *wrong test*, or *not sure*. A bug is reported and its test kept as proof; a wrong test is repaired (at most twice); a three-way split goes to a person.
5. **Measure and decide.** Stop when 90% of lines and branches are tested, when new tests stop adding coverage for 2 rounds, or after 6 rounds; otherwise write more tests for what is still untested.

| | TestPilot (baseline) | TestingTool |
|---|---|---|
| Rounds | one pass | rounds until 90% coverage, a plateau, or 6 rounds |
| Test kinds | unit | unit and API (HTTP routes) |
| Failing tests | deleted | judged: bug reported, wrong test fixed, unsure set aside |
| Running code | on the host | Docker only, no network, no secrets |
| Interface | research script | web app: paste code or a GitHub link |

## Screens

| Home | New test run |
|---|---|
| ![Home](docs/screenshots/1-home.png) | ![New test run](docs/screenshots/2-new-run.png) |

| A test expanded | Bug checks |
|---|---|
| ![A test expanded](docs/screenshots/4-test-expanded.png) | ![Bug checks](docs/screenshots/5-bug-checks.png) |

## Run it

**You need:** Node.js 22 or newer, Docker Desktop (running), and a free Gemini API key from Google AI Studio.

```sh
npm install
# put your key in a .env file at the repository root:  GEMINI_API_KEY=...
npm run api                                   # the API on http://127.0.0.1:4000 (this machine only)
NEXT_PUBLIC_DATA=api npm run dev:web          # the web app on http://localhost:3000
```

Without `NEXT_PUBLIC_DATA=api`, the web app replays a recorded example run and needs no key or Docker.

From the terminal instead:

```sh
npm run tt -- examples/pricing.js             # test one file
npm run tt -- --dir path/to/project --file lib/index.js
```

Every AI answer is cached in `.cache/llm`, so running the same thing again costs no calls. The free tier allows about 400 calls a day; the tool stops before that and a run can be resumed.

## Evaluation

TestingTool is evaluated on **BugsJS**, a benchmark of real bugs from JavaScript projects, using 13 of the 27 bugs of the Express web framework (a subset limited by the free AI quota). For each bug, the buggy version is tested; a test truly catches the bug if it fails on the buggy version and passes on the developers' fixed version (each checked 3 times to rule out flaky tests).

```sh
npm run eval -- --project express --bugs 1-13              # full tool
npm run eval -- --project express --bugs 1-13 --config testpilot
npm run eval:report                                         # tables in backend/eval/results/report/
```

Metrics: line and branch coverage, bugs detected, false alarms, bugs hidden by repairs, and the bug check's precision, recall and MCC against the answer key.

**Results** (13 Express bugs, full tool): 91.6% of lines and 79.3% of branches tested on average, but none of the 13 real bugs was triggered. These bugs need very specific inputs (an IP address as host name, a Windows path, two routes on one URL); coverage shows the lines ran, not that they ran with the input that breaks them. Of 92 failing tests, the bug check wrongly blamed the code 16 times. The TestPilot comparison on the same bugs is in progress.

## Project layout

```
frontend/          the web app (Next.js, Tailwind)
backend/core       shared types and the event contract
backend/analyzer   finds functions, routes and what their docs promise
backend/generator  the Gemini client, prompts and answer cache
backend/sandbox    the Docker runner and coverage
backend/oracle     the bug check
backend/engine     the loop, with checkpoints
backend/api        the HTTP API for the web app
backend/eval       the BugsJS harness, the TestPilot baseline, metrics
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/RESEARCH.md](docs/RESEARCH.md), [docs/UI-DESIGN.md](docs/UI-DESIGN.md).

## Tests

```sh
npm test            # unit tests of every package
npm run typecheck
npm run test:e2e    # browser tests of the web app (recorded data, no key needed)
```
