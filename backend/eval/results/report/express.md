# Results: BugsJS express

Generated 2026-12-18T11:16:53.369Z from backend/eval/results/express/.

## Results per tool

RQ1 = coverage, RQ2 = bugs revealed (a test fails on the buggy code and passes on the fixed code) and reported as possible bugs, RQ3 = bug-revealing tests that a repair turned into passing on the buggy code (hidden), RQ4 = cost.

| Tool | Bugs | Line cov. (RQ1) | Branch cov. (RQ1) | Revealed (RQ2) | **Reported** (RQ2) | False reports | Hidden (RQ3) | Requests/bug (RQ4) | Input tokens/bug (RQ4) | Stop reasons |
|---|---|---|---|---|---|---|---|---|---|---|
| langgraph | 13 | 93.8% [89.9, 97.0] | 81.4% [75.4, 86.5] | 0 | **0** | 19 | 0 of 0 | 16.8 | ~126k | round-limit 9, coverage-target 4 |
| testpilot | 13 | 66.9% [61.4, 72.2] | 48.1% [41.4, 56.3] | 1 | **0** | 0 | 0 of 1 | 51.8 | ~24k | finished 9, budget 4 |

Coverage: mean over bugs, with a 95% bootstrap CI. Requests/bug counts every AI answer a run used, cached or not, the same way for both tools. Input tokens/bug is an estimate: the mean size of the requests that were sent live, times requests/bug. TestPilot never reports bugs (it deletes failing tests), so it cannot have false reports.

**LangGraph vs TestPilot on 13 paired bugs:** line coverage 13 of 13 bugs higher with LangGraph; mean difference 26.9 points [23.2, 30.5] (line), 33.3 points [27.5, 38.4] (branch).

**McNemar (bugs revealed, 13 paired bugs):** only LangGraph 0, only TestPilot 1, p = 1.000.

## Per bug

| Bug | Tool | Target | Revealed | Reported | False reports | Hidden | Coverage | Requests | Stop |
|---|---|---|---|---|---|---|---|---|---|
| 1 | langgraph | `lib/router/index.js` | no | no | 3 | 0 | 92.73% / 81.06% | 23 | round-limit |
| 2 | langgraph | `lib/request.js` | no | no | 5 | 0 | 100% / 84.52% | 21 | round-limit |
| 3 | langgraph | `lib/response.js` | no | no | 1 | 0 | 80.62% / 60% | 19 | round-limit |
| 4 | langgraph | `lib/request.js` | no | no | 0 | 0 | 98.23% / 82.05% | 12 | round-limit |
| 5 | langgraph | `lib/utils.js` | no | no | 1 | 0 | 98.77% / 90.91% | 6 | coverage-target |
| 6 | langgraph | `lib/application.js` | no | no | 0 | 0 | 93.55% / 83.33% | 34 | round-limit |
| 7 | langgraph | `lib/response.js` | no | no | 1 | 0 | 80.65% / 62.5% | 9 | round-limit |
| 8 | langgraph | `lib/application.js` | no | no | 3 | 0 | 98.25% / 90.16% | 19 | coverage-target |
| 9 | langgraph | `lib/application.js` | no | no | 0 | 0 | 97.4% / 87.27% | 27 | round-limit |
| 10 | langgraph | `lib/router/index.js` | no | no | 2 | 0 | 95.51% / 84.06% | 15 | round-limit |
| 11 | langgraph | `lib/response.js` | no | no | 3 | 0 | 85.54% / 69.36% | 18 | round-limit |
| 12 | langgraph | `lib/router/layer.js` | no | no | 0 | 0 | 100% / 92.86% | 6 | coverage-target |
| 13 | langgraph | `lib/router/index.js` | no | no | 0 | 0 | 97.66% / 90.74% | 10 | coverage-target |
| 1 | testpilot | `lib/router/index.js` | no | no | 0 | 0 | 62.73% / 41.67% | 58 | finished |
| 2 | testpilot | `lib/request.js` | no | no | 0 | 0 | 63.48% / 40.48% | 48 | finished |
| 3 | testpilot | `lib/response.js` | yes | no | 0 | 0 | 47.69% / 30.73% | 58 | finished |
| 4 | testpilot | `lib/request.js` | no | no | 0 | 0 | 63.72% / 43.59% | 48 | finished |
| 5 | testpilot | `lib/utils.js` | no | no | 0 | 0 | 82.72% / 81.82% | 57 | finished |
| 6 | testpilot | `lib/application.js` | no | no | 0 | 0 | 64.52% / 34.85% | 60 | budget |
| 7 | testpilot | `lib/response.js` | no | no | 0 | 0 | 52.58% / 36.98% | 57 | finished |
| 8 | testpilot | `lib/application.js` | no | no | 0 | 0 | 77.78% / 50.82% | 60 | budget |
| 9 | testpilot | `lib/application.js` | no | no | 0 | 0 | 73.38% / 45.45% | 60 | budget |
| 10 | testpilot | `lib/router/index.js` | no | no | 0 | 0 | 62.86% / 49.28% | 60 | budget |
| 11 | testpilot | `lib/response.js` | no | no | 0 | 0 | 65.86% / 46.24% | 53 | finished |
| 12 | testpilot | `lib/router/layer.js` | no | no | 0 | 0 | 69.35% / 57.14% | 27 | finished |
| 13 | testpilot | `lib/router/index.js` | no | no | 0 | 0 | 82.46% / 66.67% | 27 | finished |
