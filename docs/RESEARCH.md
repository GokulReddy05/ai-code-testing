# TestingTool — Research Plan

> **Revision 2026-12-18: the oracle was removed.** The loop is now a LangGraph agent graph (`backend/engine/src/graph.ts`): analyzer → test_writer → runner → repairer → measure → decide. A failing test is repaired at most twice; a test still failing after that is reported as a **possible bug** (`RepairEvent.outcome = "possible-bug"`). There are no verdicts, votes, `backend/oracle` package or `full`/`no-oracle` eval configs any more: the eval compares `langgraph` with `testpilot`. Sections below that describe the oracle are kept as history only.

## 1. Problem

LLM test generators (TestPilot, CoverUp, ChatTester…) treat a failing generated test as a broken test. They repair it until it passes, or they drop it. When the code under test is buggy, the "repaired" test now asserts the buggy behaviour, so the bug is hidden instead of reported.

## 2. Contribution

An **intent-aware oracle** inside a coverage-driven generation loop. For each failing test, it decides **test bug** (repair it) or **code bug** (report it, keep the test). It works in two steps:
- It builds an intent spec **without seeing the function body**: signature, names, JSDoc, README, OpenAPI.
- It classifies each failure with 3-sample majority voting.

## 2a. Second contribution: intent coverage with boundary obligations

**The problem:** coverage-driven loops (TestPilot, CoverUp, and our own M2 loop) stop when lines and branches are covered. A bug that is *missing code*, such as a forgotten range check, has no line to cover, so the loop stops before checking what the documentation promises.

**The method:**
1. **Checklist.** The analyzer turns each public unit's docs into promises (`intentClauses`): behaviour, documented parameters, return value, documented errors.
2. **Boundary obligations.** Promises containing a range are split by pattern rules, deterministically and without AI:
   - error promises get one item per **invalid side**: "throws when pct is below 0" and "above 100"
   - parameter promises get one item per **limit**: "pct at 0" and "pct at 100"
3. **Claims.** Each generated test lists the promise ids it checks.
4. **Verified claims.** A claim counts only if that test actually ran at least one line of the promised unit.
5. **Stop rule.** The coverage target only counts once intent coverage is 100%. Gains in intent coverage count as progress for the plateau rule.

**Ablation:** `--no-intent` gives code coverage only. Intent coverage is still recorded, so both arms can be compared.

**Motivating runs** (`examples/pricing.js`, planted bug: a negative discount is not rejected; `gemini-3.5-flash-lite`, 2026-12-13):

| Loop | Runs | Bug-revealing test written |
|---|---|---|
| Code coverage only | 2 | 0 of 2: both stopped at 100% coverage |
| Intent coverage, without boundary split | 2 | 1 of 2: a one-sided test ticked the two-sided promise |
| Intent coverage with boundary obligations | 2 | **2 of 2** |

This is an anecdote, not evidence. The evaluation measures it across BugsJS bugs, with repeats.

**Known weakness:**
- Claim verification works at the level of whole units.
- A test that bundles several checks ("applies discount and handles limits correctly") can claim many promises at once.
- Possible mitigations: cap the claims per test, or check that a boundary claim's input actually crosses that boundary.
- This goes in the threats section.

## 3. Research questions

| RQ | Question | Main metric |
|---|---|---|
| RQ1 | How accurate is the oracle? | **MCC** for "code bug" vs. not |
| RQ2 | How many real bugs does TestingTool find? | **Bugs detected** (number and %) |
| RQ3 | Does "repair everything" hide bugs? | **Bug-hiding rate** of the no-oracle loop |
| RQ4 | Test quality and cost | **Mutation score** and coverage of the target file, plus calls and tokens |
| RQ5 | Which intent sources matter? | **ΔMCC** when each source is removed |
| RQ6 | Does intent coverage find bugs that code coverage misses? | **Bugs detected**: intent coverage vs. `--no-intent`, on the same bugs |

## 3a. Metrics (the exact definitions used in the paper)

**Unit of analysis.**
- A *verdict* is one failing generated test, together with the oracle's label for it.
- A *bug* is one BugsJS bug.
- The truth label comes from comparing the buggy and fixed versions (§4).

### RQ1: Oracle accuracy
| Metric | Definition | Why |
|---|---|---|
| **MCC** (main metric) | Matthews correlation coefficient over code bug vs. not | Failing tests are mostly test bugs, so the classes are very unbalanced. MCC can't be inflated by always guessing the common class. |
| Precision / recall / F1 (code bug) | `unsure` counts as "not flagged" (§5) | The numbers readers know |
| Confusion matrix and per-class results | 3 predicted labels (code bug / test bug / unsure) × 2 true classes | Shows what kind of mistakes happen |
| Abstention rate | share of `unsure` verdicts; we also report precision and recall on decided verdicts only | An honest picture of abstaining |
| Calibration | Brier score + reliability diagram of the confidence scores | Whether the confidence shown in the UI can be trusted |
| Vote agreement | share of 3-0 vs. 2-1 votes, and the accuracy of each | Justifies the 3-vote design |

### RQ2: Bug detection
| Metric | Definition |
|---|---|
| **Bugs detected** (main metric) | Bugs with at least one generated test that fails on buggy, passes on fixed, **and was reported as a code bug** |
| Revealed but not reported | A bug-revealing test existed, but the oracle didn't flag it |
| Overlap diagram | Which bugs each tool finds: TestingTool, TestPilot, no-oracle |
| False alarms per bug | Code-bug reports that are not real (the cost to developers) |

### Appendix (optional): fault localization over the generated tests

> Not a paper headline: Ochiai is established prior work. This is kept as a small supporting measurement if space allows.


For each detected code bug, TestingTool ranks the lines of the target file with **Ochiai**.
- **Spectra:** the per-test line coverage of the tests it generated.
- **Failing tests:** those judged a code bug.
- **Passing tests:** those that passed, plus those that passed after a repair.
- **Left out:** test-bug and unsure failures.

| Metric | Definition |
|---|---|
| **Rank of the first fixed line** (main metric) | Position of the first line changed by the BugsJS fix, counted pessimistically: tied lines are counted as ranked ahead of it |
| Top-1 / Top-3 / Top-5 | Share of bugs whose first fixed line is ranked within 1, 3 or 5 |
| EXAM score | rank ÷ executable lines in the file: the share of code a developer reads before reaching the bug |

- No LLM calls are needed.
- The ground truth is `git diff -U0 Bug-N-test Bug-N-full -- <file>`. Pure insertions count the lines around the gap.

**First data point (Express bug 1, `lib/router/index.js`, 2026-12-12):**
- This run used the project's **own** test suite as the spectra, not generated tests. It is a check that the pipeline works.
- The fixed lines are 210, 494 and 495.
- Ochiai's top 3 lines were 156, 157 and 210, all with score 0.5.
- The first fixed line ranks **3rd** (pessimistic). That is a Top-3 hit.

**Limitation (listed as a threat):** SBFL ranks lines that *ran*. A bug that consists of missing code is localized only through the lines around it.

### RQ3: Bug hiding
| Metric | Definition |
|---|---|
| **Bug-hiding rate** (main metric) | Bug-revealing tests that the no-oracle loop "repaired" until they pass on the buggy code, so they now assert the buggy behaviour, ÷ all bug-revealing tests generated |
| Bugs lost | Bugs TestingTool reports but the no-oracle loop ends up hiding |

### RQ4: Test quality and cost
| Metric | Definition |
|---|---|
| Coverage of the target file | line and branch coverage: the final value and the value after each round |
| **Mutation score** of the target file | Stryker kills ÷ (kills + survivors) on the final suite. It needs no LLM calls. |
| Coverage per call | area under the coverage-vs-LLM-calls curve |
| Valid-test rate | generated tests that load and run |
| Flaky-test rate | tests with different results across 3 re-runs |
| Cost | LLM calls, input/output tokens, the paid-price $ equivalent, wall-clock time, rounds |
| Stop reasons | how often each `StopReason` ended a run |

### RQ5: Ablation
- The change in MCC and F1 against the full oracle when each source is removed: JSDoc, README, OpenAPI.
- Plus "body visible", which tests whether hiding the function body is really what helps.

### Statistics
- **Repeats:** results are reported as mean ± standard deviation, with **95% bootstrap confidence intervals** for precision, recall and MCC.
- **Paired, per-bug comparisons** (every tool runs on the same bugs):
  - bug detected yes/no: **McNemar's test**
  - coverage, mutation score and cost: **Wilcoxon signed-rank test** + **Vargha–Delaney Â12** effect size
- **Many comparisons at once:** Holm correction.
- **Label check:** about 100 randomly sampled verdicts are labelled by hand by 2 people. We report **Cohen's κ** between them, and the automatic labels' accuracy against the agreed manual labels.
- **Target:** 3 repeats of TestingTool. The final bug count (about 25–40) and whether to use the paid backup are decided after the Dec 23 trial run.

### Reproducibility package
- Code, Docker image digests, every `RunManifest` and checkpoint.
- **The LLM response cache**, so anyone can replay the evaluation without an API key.
- The scripts that build every table and figure.
- All archived on Zenodo with a DOI, aiming for the Available and Reusable artifact badges.
- An arXiv preprint at submission.

`backend/eval` computes all of the above and writes tables (LaTeX + CSV) and figures to `backend/eval/results/report/`.

## 4. Ground truth (automatic)

Every failing test generated on the **buggy** version is also run on the **fixed** version:
- fails on buggy, passes on fixed → **real code bug**
- fails on both → **test bug**
- each test is re-run 3× to filter out flaky tests
- a random sample is checked by hand

### Protocol for each bug (agreed 2026-12-12)
1. **Code under test:** the buggy version (tag `Bug-N`), with the project's own tests **removed**. The fixed version for labelling is `Bug-N-fix` (the fixed source, also without tests). Not `Bug-N^`: that is an unrelated earlier commit (checked with `git diff`, 2026-12-13). Otherwise the existing suite (about 99% line coverage on Express) leaves nothing to generate, and the bug-revealing test would be handed to the tool.
2. **Target:** the file(s) changed by the fix, for example `lib/router/index.js` for Express bug 1. Coverage is measured on the target only.
3. **Labelling:** after the run, every version of every failing generated test (as first written, and after each repair) is re-run 3× on the buggy and 3× on the fixed version (`backend/eval/src/label.ts`).
4. **Environment noise:** under the Docker Node image, some of the project's own tests fail on both versions. Express bug 1 has 11 such tests, and BugsJS records the same 11. Generated tests that fail on both versions for environmental reasons count as test bugs. That is the correct verdict, because the test does not reveal the real bug.

### Trial result (Express bug 1, Node 8, Docker, `--network none`)
- 741 tests in total.
- 12 fail on the buggy version and 11 on the fixed version.
- **Exactly one** test fails on buggy and passes on fixed: "OPTIONS should only include each method once" (buggy output `GET,PUT,GET`).
- Coverage is 98.9% lines and 91.5% branches, against 98.95% / 91.96% in BugsJS.

## 5. How `unsure` counts in RQ1

- **Main metric:** `unsure` means "not flagged".
  - Precision = real code bugs among the tests marked `code bug`. `unsure` does not lower it.
  - Recall = tests correctly marked `code bug` ÷ all real code bugs. `unsure` on a real code bug counts as a **miss**.
  - So the tool cannot look better by saying `unsure` more often.
- **Also reported:**
  - the abstention rate (share of verdicts that are `unsure`)
  - precision and recall on decided verdicts only
- **Sensitivity check:** `unsure` counted as `code bug`, the most aggressive reading.

## 6. Subjects and baselines

- **Subjects:** a BugsJS subset of about 40 bugs from 3–4 projects, starting with Express. BugsInPy comes later, in the Python phase.
- **Baselines:**
  - **TestPilot** (githubnext), re-run with the same Gemini model so the comparison is fair.
  - **No-oracle loop**: TestingTool with the oracle off, so every failure is repaired (CoverUp-style).
  - Real CoverUp joins with BugsInPy.

## 7. Model settings

| Call | Temperature | Samples |
|---|---|---|
| generation, repair, intent extraction, expected-value prediction | 0 | 1 |
| oracle classification | 0.7 | 3, majority vote |

Everything is recorded in each run's `RunManifest`.

## 8. Budget (Gemini free tier)

> **TODO (Dec 12):** replace the estimates below with the real RPM/TPM/RPD from AI Studio.

- Expected free-tier limits:
  - Flash-Lite: about 500 requests/day
  - Flash: about 20 requests/day
  - Pro: none
- Each call uses about 7.5k tokens (6k in, 1.5k out).

| Configuration | Calls per bug |
|---|---|
| TestingTool, full (run 2×) | ~21 × 2 |
| No-oracle loop | ~9 |
| TestPilot with Gemini | ~10 |
| RQ5 ablations (oracle only, on the failures already recorded) | ~36 |
| **Total** | **~97** |

- 40 bugs × 97 ≈ **3,900 calls ≈ 29M tokens** (23.4M input, 5.9M output), which is about **8 days** at 500 calls a day.
- **If the limits are lower, cut in this order:**
  1. TestingTool runs once instead of twice.
  2. RQ5 drops to 2 variants.
  3. 30 bugs instead of 40.
- **Paid backup (Flash-Lite):**
  - full evaluation: about $5 (2.5 Flash-Lite), $15 (3.1) or $22 (3.5)
  - the Batch API costs about half that

### Budget, first measurement (2026-12-12)
- One write-tests call on a small file used **815 input + 335 output tokens**. The plan assumed about 6,000 + 1,500.
- Larger BugsJS files will use more, but the token budget is likely conservative.
- The free tier's real *requests per day* is still the binding limit. It will be measured on the trial run.
- Model in use: `gemini-3.5-flash-lite`, chosen automatically as the newest Flash-Lite available to the key.

## 9. Related work (to cite and set apart)

| Work | What it does | How TestingTool differs |
|---|---|---|
| "Design choices made by LLM-based test generators prevent them from finding bugs" (arXiv 2412.14137) | Shows that repair/discard designs hide bugs | Our motivation. We propose and evaluate a fix: classify, then repair or report |
| "Can we find bugs using LLM-generated oracles?" (arXiv 2410.21136) | Studies whether LLM oracles catch bugs | We classify failures **inside** a coverage loop, using intent extracted without the body |
| CANDOR (arXiv 2506.02943) | Multi-agent JUnit test generation with strong oracles | Java. We target JS/TS with unit + API tests on BugsJS |
| Nexus (arXiv 2510.26423) | Multi-agent, execution-grounded oracle synthesis | Generates oracles. We judge failing tests after they run |
| IntentionTest (arXiv 2507.20619) | Intent-guided, project-specific test generation | Uses intent to **generate** tests. We use intent to **judge** failures |
| Bodicoat et al. (arXiv 2601.05542) | How prompt content affects LLM oracle quality | Same "fails on buggy, passes on fixed" check; ours is a repair-or-report decision in a loop |
| TestPilot (githubnext) / TestPilot2 | LLM unit tests for npm packages | Baseline |
| CoverUp | Coverage-guided LLM test generation (Python) | Baseline for the Python phase |

## 10. Threats to validity

- **Thin intent in older projects.** In Express bug 1, `proto.handle` (153 lines) has intent consisting only of its signature and the one-line summary "Dispatch a req, res into the router.", with no `@param` types and no README section. The oracle will often have little to go on in BugsJS, and we expect more `unsure` verdicts there. RQ5 measures exactly this; we also report how much intent each unit has, counted by source.

- Gemini may have seen BugsJS during training (data leakage).
- The free-tier quota forces a small model and a subset of bugs.
- A fixed version may be incomplete, which can mislabel a test bug.
- The oracle samples at temperature 0.7, which adds randomness. Repeats and the vote reduce it.
