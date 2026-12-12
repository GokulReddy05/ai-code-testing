---
name: run-eval
description: Run or resume the TestingTool BugsJS evaluation (full tool, baselines, ablations) within the Gemini daily quota, and say where the results landed.
---

# Run the TestingTool evaluation

> Status: `backend/eval` is built on Dec 21–22. Until then, say so and stop; don't improvise a harness.

## Before starting
1. Docker Desktop is running: `docker ps` works.
2. `.env` exists with `GEMINI_API_KEY`, `GEMINI_MODEL` and `GEMINI_DAILY_CALL_LIMIT`. Ask the user to confirm this. **Never read `.env` yourself.**
3. Tell the user which configuration and bug subset will run, and the expected call count (see `docs/RESEARCH.md`, "Budget"). Wait for a "yes".

## Run
- One project: `npm run eval -- --project express`
- One configuration: `npm run eval -- --project express --config full|no-oracle|testpilot|ablation-<name>`
- Trial run: `npm run eval -- --project express --limit 5`

## When the daily quota runs out
- The run stops cleanly with `StopReason: quota` and leaves `runs/<id>/checkpoint.json`.
- Resume the next day (the quota resets at midnight Pacific time): `npm run eval -- --resume <runId>`
- Cached responses are replayed for free, so a resume never pays twice for the same call.

## Where results land
- Per run: `runs/<id>/` holds `checkpoint.json` and `manifest.json` (git-ignored).
- Paper data: `backend/eval/results/<date>-<config>.json` (committed after the user says yes).
- Tables and charts: `npm run eval:report` → `backend/eval/results/report/`.

## Afterwards
Report to the user:
- bugs completed / total
- calls used today
- stop reasons
- any failures

Then propose the next run.
