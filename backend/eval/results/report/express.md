# Results: BugsJS express

Generated 2026-12-13T14:49:58.707Z from backend/eval/results/express/.

**Not scored (the run crashed and will be re-run):** bug 11 (full): fetch failed; bug 12 (full): Installing dependencies failed:; bug 13 (full): Installing dependencies failed:.

## RQ1: Oracle accuracy (full tool)

Judged tests with a truth label: **77** (0 truly reveal the bug).

| Metric | Value [95% bootstrap CI] |
|---|---|
| **MCC** | **0.00** [0.00, 0.00] |
| Precision (code bug) | 0.0% [0.0%, 0.0%] |
| Recall (code bug) | – |
| F1 | 0.0% |
| Abstention (unsure) | 66.2% |
| Brier score (lower is better) | 0.308 |
| Unanimous votes (3-0) | 68, accuracy 86.8% |
| Split votes (2-1) | 9, accuracy 66.7% |

| | truly a code bug | not a code bug |
|---|---|---|
| judged code bug | 0 | 12 |
| judged test bug / unsure | 0 | 65 |

## RQ2–RQ4: Per configuration

| Config | Bugs | Revealed | **Detected** | False alarms | Hidden (RQ3) | Line cov. | Branch cov. | Calls/bug | Stop reasons |
|---|---|---|---|---|---|---|---|---|---|
| full | 10 | 0 | **0** | 12 | 0 of 0 | 89.9% | 76.6% | 37.1 | round-limit 7, coverage-target 1, plateau 1, budget 1 |

Calls/bug counts live Gemini calls over all sessions of a run. For a run resumed after a crash it is a lower bound: calls made after the crashed session's last progress event are not logged.

## Per bug

| Bug | Config | Target | Revealed | Detected | False alarms | Hidden | Coverage | Calls | Stop |
|---|---|---|---|---|---|---|---|---|---|
| 1 | full | `lib/router/index.js` | no | no | 0 | 0 | 80.91% / 70.45% | 44 | round-limit |
| 2 | full | `lib/request.js` | no | no | 3 | 0 | 93.91% / 83.33% | 37 | round-limit |
| 3 | full | `lib/response.js` | no | no | 1 | 0 | 79.69% / 58.05% | 30 | round-limit |
| 4 | full | `lib/request.js` | no | no | 0 | 0 | 94.69% / 78.21% | 22 | round-limit |
| 5 | full | `lib/utils.js` | no | no | 0 | 0 | 98.77% / 90.91% | 11 | coverage-target |
| 6 | full | `lib/application.js` | no | no | 1 | 0 | 90.97% / 78.79% | 54 | round-limit |
| 7 | full | `lib/response.js` | no | no | 2 | 0 | 84.52% / 66.67% | 18 | round-limit |
| 8 | full | `lib/application.js` | no | no | 2 | 0 | 93.57% / 83.61% | 44 | plateau |
| 9 | full | `lib/application.js` | no | no | 3 | 0 | 94.81% / 76.36% | 60 | budget |
| 10 | full | `lib/router/index.js` | no | no | 0 | 0 | 86.94% / 79.71% | 51 | round-limit |
