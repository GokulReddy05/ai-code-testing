# TestingTool — Research Plan

## 1. Problem

LLM test generators (TestPilot, CoverUp, ChatTester…) treat a failing generated test as a broken test. They repair it until it passes, or they drop it. When the code under test is buggy, the "repaired" test now asserts the buggy behaviour, so the bug is hidden instead of reported.

## 2. Contribution

An **intent-aware oracle** inside a coverage-driven generation loop. For each failing test, it decides **test bug** (repair it) or **code bug** (report it, keep the test). It works in two steps:
- It builds an intent spec **without seeing the function body**: signature, names, JSDoc, README, OpenAPI.
- It classifies each failure with 3-sample majority voting.

## 3. Research questions

| RQ | Question | Metric |
|---|---|---|
| RQ1 | How accurate is the oracle? | precision, recall and F1 for "code bug" |
| RQ2 | How many real bugs does TestingTool find? | BugsJS bugs detected vs. TestPilot and the no-oracle loop |
| RQ3 | Does "repair everything" hide bugs? | bugs lost by the no-oracle loop |
| RQ4 | Coverage and cost | final line/branch coverage, rounds, calls, tokens, time, stop reasons |
| RQ5 | Which intent sources matter? | ablation: no JSDoc / no README / body shown to the oracle |

## 4. Ground truth (automatic)

Every failing test generated on the **buggy** version is also run on the **fixed** version:
- fails on buggy, passes on fixed → **real code bug**
- fails on both → **test bug**
- each test is re-run 3× to filter out flaky tests
- a random sample is checked by hand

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

- Gemini may have seen BugsJS during training (data leakage).
- The free-tier quota forces a small model and a subset of bugs.
- A fixed version may be incomplete, which can mislabel a test bug.
- The oracle samples at temperature 0.7, which adds randomness. Repeats and the vote reduce it.
