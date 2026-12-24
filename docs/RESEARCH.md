# TestingTool: Research Plan and Results

> Rewritten on 2026-12-18 for the LangGraph direction. The earlier plan was built around an intent-aware oracle, which was removed; git history keeps it.

## 1. Problem

LLM test generators such as TestPilot make one pass over the code and delete every failing test. Large parts of the code stay untested, and the developer never sees a failing test that might have been right.

## 2. What we built

A **LangGraph multi-agent loop** that writes unit and API tests round after round:

analyzer → test_writer → runner → repairer → measure → decide → (next round, or stop)

- Each new round aims at the lines and branches that are still untested.
- A failing test is repaired at most twice. If it still fails, it is reported as a **possible bug**; if it crashed by itself without checking the code, it is removed as broken.
- Fixed rules end the loop: coverage of 90% (lines and branches), a plateau, 6 rounds, or the budget.

## 3. Research questions

| RQ | Question | Measured as |
|---|---|---|
| RQ1 | Does the loop cover more code than a single pass? | line and branch coverage of the file changed by the fix, paired by bug |
| RQ2 | Does it reveal and report more real bugs? | bugs with a test that fails on buggy and passes on fixed; false reports |
| RQ3 | Do repairs hide bugs? | bug-revealing tests that a repair turned into tests that pass on the buggy code |
| RQ4 | What does it cost? | AI requests and tokens per bug, stop reasons |

**Definitions**
- **Revealed:** any version of a generated test, as first written or repaired, fails on buggy 3 of 3 times and passes on fixed 3 of 3 times. The same rule applies to both tools.
- **Reported:** the latest version of a test reported as a possible bug is bug-revealing.
- **False report:** a possible-bug report whose latest version is neither bug-revealing nor flaky.
- **Requests:** every AI answer a run used, cached or not. Tokens of cached answers are not recorded per run, so input tokens per bug is an estimate: the mean size of live requests × requests per bug.

**Statistics:** 95% bootstrap confidence intervals over bugs; McNemar's exact test for bugs revealed.

## 4. Ground truth (automatic)

Every version of every generated test that ever failed on the buggy version is re-run 3× on the buggy and 3× on the fixed version:
- fails on buggy, passes on fixed → **reveals the bug**
- fails on both → **wrong test**
- passes on buggy → e.g. a repaired version
- mixed results → **flaky**, left out

A version that is not valid JavaScript cannot pass anywhere, so it counts as a wrong test and is left out of the run.

### Protocol for each bug (agreed 2026-12-12)
1. **Code under test:** the buggy version (tag `Bug-N`), with the project's own tests **removed**. The fixed version for labelling is `Bug-N-fix` (the fixed source, also without tests). Not `Bug-N^`: that is an unrelated earlier commit (checked with `git diff`, 2026-12-13). Otherwise the existing suite (about 99% line coverage on Express) leaves nothing to generate, and the bug-revealing test would be handed to the tool.
2. **Target:** the file(s) changed by the fix, for example `lib/router/index.js` for Express bug 1. Coverage is measured on the target only.
3. **Labelling:** after the run, every version of every failing generated test (as first written, and after each repair) is re-run 3× on the buggy and 3× on the fixed version (`backend/eval/src/label.ts`).
4. **Environment noise:** under the Docker Node image, some of the project's own tests fail on both versions. Express bug 1 has 11 such tests, and BugsJS records the same 11. Generated tests that fail on both versions for environmental reasons count as test bugs. That is the correct label, because the test does not reveal the real bug.

### Trial result (Express bug 1, Node 8, Docker, `--network none`)
- 741 tests in total.
- 12 fail on the buggy version and 11 on the fixed version.
- **Exactly one** test fails on buggy and passes on fixed: "OPTIONS should only include each method once" (buggy output `GET,PUT,GET`).
- Coverage is 98.9% lines and 91.5% branches, against 98.95% / 91.96% in BugsJS.

## 5. Setup

- **Subjects:** Express bugs 1–13 of BugsJS (13 of its 27 Express bugs, limited by the free AI quota). Node 8, in Docker, no network.
- **Baseline:** our re-implementation of TestPilot's algorithm (prompt variants, one test per prompt, one retry with the error, passing tests kept), with the same model and the same cap of 60 requests per bug.
- **Model:** `gemini-3.5-flash-lite`, temperature 0, one sample, for writing and repairing tests. Every answer is cached, so a re-run costs no calls.

## 6. Results (2026-12-24)

Source: `backend/eval/results/report/express.md`, built by `npm run eval:report`. All 13 bugs were run again after the repair guard was added (a repair may not change the input a test gives the code). The run of 2026-12-18, before the guard, is in git history: 93.8% lines, 81.4% branches, 19 false reports, no bug revealed.

| | TestingTool (`langgraph`) | TestPilot |
|---|---|---|
| Line coverage, mean [95% CI] | 93.2% [89.4, 96.5] | 66.9% [61.4, 72.2] |
| Branch coverage, mean [95% CI] | 79.5% [73.7, 84.9] | 48.1% [41.4, 56.3] |
| Bugs revealed | 0 of 13 | 1 of 13 (bug 3) |
| Bugs reported | 0 | 0 |
| False reports | 21 | none possible: it deletes failing tests |
| Bug-revealing tests hidden by a repair | 0 of 0 | 0 of 1 |
| AI requests per bug | 16.5 | 51.8 |
| Input tokens per bug (estimate) | ~104k | ~24k |
| Stop reasons | round limit 8, coverage target 3, plateau 2 | finished 9, budget 4 |

**RQ1: yes.** TestingTool is higher on 13 of 13 bugs: +26.3 points of lines [22.7, 30.1] and +31.4 points of branches [26.3, 35.8]. The rounds matter. After round 1 it covers less than TestPilot's full pass:

| After round | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| Line coverage | 47.8% | 77.5% | 87.0% | 90.4% | 91.9% | 93.2% |
| Branch coverage | 29.8% | 59.6% | 69.9% | 74.7% | 77.3% | 79.5% |

(Mean over the 13 bugs; a run that stopped early keeps its last value.)

**RQ2: no.** None of TestingTool's 370 tests revealed a bug. 86 tests failed at first: 36 were repaired, 29 were broken and removed, and 21 were reported as possible bugs, all of them wrong tests. TestPilot's retry produced one bug-revealing test (bug 3, `res.format` with only a default handler) and then deleted it, so the user would not have seen it. One bug of difference is not significant (McNemar p = 1.0).

**RQ3: not answerable on these bugs,** because TestingTool wrote no bug-revealing test that a repair could hide. One real run shows that it can happen: in `run-20261218-135527-34ca` on `examples/pricing.js`, the test "throws RangeError when discount percent is below 0" correctly failed for -1. The repairer changed the input to 101, the test passed, and the run ended with 100% coverage and no report. The repair guard was added because of this run: the same file is now reported (`run-20261224-113251-b31a`). On the 13 Express bugs the guard changed little: false reports went from 19 to 21, and still no bug was revealed. A repair can still change the expected result.

**RQ4: mixed.** About a third of TestPilot's requests (16.5 against 51.8), but about 4 times its input tokens, because each request carries the whole source file.

**What this supports:** repeated, coverage-aimed rounds raise coverage a lot. **What it does not support:** that the tool finds more bugs, or that its repairs are safe.

## 7. Threats to validity

- **Small sample:** 13 bugs from one project, one run per bug, one small model.
- **Coverage is not counted over identical test sets.** TestingTool's coverage includes its possible-bug tests, which still fail; TestPilot's final suite holds passing tests only.
- **The tool was changed after a first evaluation on the same 13 bugs.** The repair guard was added between the two runs, so the bugs are not unseen data. The headline results did not improve.
- **One labelling exception:** on bug 11, one test crashed the whole labelling file, so its versions were labelled one file at a time. No TestPilot result needed this.
- **The baseline is our re-implementation,** run with Gemini rather than its original model. It also targets functions marked `@private`, so both tools aim at the same file.
- **Training data:** Gemini may have seen Express and its fixes.
- **Fixed versions** may change unrelated behaviour, which can mislabel a test.
- **Repairs assume the test is wrong,** so a correct test can be rewritten to agree with a bug (see RQ3).
- **Repo files with faked imports:** the database or service itself is not checked, only the file's own logic. The evaluation uses no fakes.

## 8. Related work (check each citation before submission)

| Work | What it does | Relation |
|---|---|---|
| TestPilot (Schäfer et al., IEEE TSE 2024) | LLM unit tests for npm packages, single pass | Baseline |
| CoverUp | Coverage-guided LLM test generation for Python | Closest loop; we target JS/TS, with unit and API tests |
| "Design choices made by LLM-based test generators prevent them from finding bugs" (arXiv 2412.14137) | Shows that repair/discard designs hide bugs | Explains our RQ2 and RQ3 outcome |
| "Can we find bugs using LLM-generated oracles?" (arXiv 2410.21136) | Studies LLM-written expected values | Future work for our reports |
| BugsJS (Gyimesi et al., ICST 2019) | Benchmark of real JavaScript bugs | Our subjects |
