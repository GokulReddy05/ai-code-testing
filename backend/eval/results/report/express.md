# Results: BugsJS express

Generated 2026-12-14T15:18:37.320Z from backend/eval/results/express/.

## RQ1: Oracle accuracy (full tool)

Judged tests with a truth label: **92** (0 truly reveal the bug).

| Metric | Value [95% bootstrap CI] |
|---|---|
| **MCC** | **0.00** [0.00, 0.00] |
| Precision (code bug) | 0.0% [0.0%, 0.0%] |
| Recall (code bug) | – |
| F1 | 0.0% |
| Abstention (unsure) | 66.3% |
| Brier score (lower is better) | 0.327 |
| Unanimous votes (3-0) | 82, accuracy 85.4% |
| Split votes (2-1) | 10, accuracy 60.0% |

| | truly a code bug | not a code bug |
|---|---|---|
| judged code bug | 0 | 16 |
| judged test bug / unsure | 0 | 76 |

## RQ2–RQ4: Per configuration

| Config | Bugs | Revealed | **Detected** | False alarms | Hidden (RQ3) | Line cov. | Branch cov. | Calls/bug | Stop reasons |
|---|---|---|---|---|---|---|---|---|---|
| full | 13 | 0 | **0** | 16 | 0 of 0 | 91.6% | 79.3% | 34.4 | round-limit 8, coverage-target 3, plateau 1, budget 1 |
| testpilot | 4 | 0 | **0** | 0 | 0 of 0 | 60.2% | 40.3% | 51.8 | finished 4 |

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
| 11 | full | `lib/response.js` | no | no | 4 | 0 | 93.17% / 78.61% | 33 | round-limit |
| 12 | full | `lib/router/layer.js` | no | no | 0 | 0 | 100% / 92.86% | 9 | coverage-target |
| 13 | full | `lib/router/index.js` | no | no | 0 | 0 | 98.25% / 93.52% | 34 | coverage-target |
| 2 | testpilot | `lib/request.js` | no | no | 0 | 0 | 63.48% / 40.48% | 48 | finished |
| 3 | testpilot | `lib/response.js` | no | no | 0 | 0 | 47.69% / 30.73% | 58 | finished |
| 4 | testpilot | `lib/request.js` | no | no | 0 | 0 | 63.72% / 43.59% | 48 | finished |
| 11 | testpilot | `lib/response.js` | no | no | 0 | 0 | 65.86% / 46.24% | 53 | finished |
