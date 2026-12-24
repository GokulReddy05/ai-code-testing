# Live demo: checklist and script (about 3 minutes)

## The day before
- [ ] `git pull`, then `npm install`.
- [ ] Docker Desktop starts and shows "Engine running".
- [ ] `.env` holds `GEMINI_API_KEY` (never show this file on screen).
- [ ] Do one full rehearsal with the steps below. The run's AI answers are then cached, so the demo itself costs **0 calls** and does not depend on Google's servers.
- [ ] Laptop plugged in; sleep turned off; notifications muted.

## 15 minutes before
1. Start Docker Desktop. Wait for "Engine running".
2. Terminal 1: `npm run api`, wait for `TestingTool API on http://127.0.0.1:4000`.
3. Terminal 2: `NEXT_PUBLIC_DATA=api npm run dev:web`, wait for `Ready`.
4. Open http://localhost:3000 and click through Home, New test run and one old run, so every page is compiled before the panel watches.
5. Zoom the browser to 110–125% so the back row can read it.

**Plan B** (no Docker or no internet): stop terminal 2, run `npm run dev:web` (without `NEXT_PUBLIC_DATA=api`). The app replays a built-in example on the same code. It was written by hand to show every screen, so say "this is example data", not "this is a recorded run".

## The script

| Step | Click | Say |
|---|---|---|
| 1 | **Home** | "TestingTool tells you whether your code works under different conditions. You paste a file or give a GitHub link; AI agents write a test for each condition, run them safely in Docker, fix their own wrong tests, and report what doesn't work." |
| 2 | **New test run** | "I paste a file, or I could give a GitHub link to any JavaScript project. There is nothing to configure: it writes unit tests for functions and API tests for routes, and stops by fixed rules." |
| 3 | Point at line 9 of `pricing.js` | "The comment promises a RangeError if the discount is outside 0 to 100, but the code only checks above 100. That is a planted bug. Watch what happens to the test for it." |
| 4 | **Start test run** | "It works in rounds, as a LangGraph agent graph: an analyzer reads the code, a test writer writes tests, a runner runs them in Docker, a repairer fixes failing tests, then it measures coverage and decides whether to go on." (about 30–60 s) |
| 5 | Result line and the report table | "For every test: the input, the expected output, the actual output, and PASS or FAIL. 100% of lines and branches tested." |
| 6 | The failed row "throws RangeError when discount percent is below 0", then **Possible bugs** | "The test writer tried `applyDiscount(100, -1)`. The comment promises a RangeError, but the code finished without one, so the test failed. The repairer may fix a test's set-up, but it is not allowed to change the input being tested, so it could not turn -1 into 101 to make the test pass. After two tries the test still fails, so it is kept and reported. The row says what ran, why it failed, and what to do: fix the code if a RangeError is right." |
| 7 | **Your code** tab | "And which lines the tests ran." |
| 8 | Results slide or `backend/eval/results/report/express.md` | "On 13 real Express bugs we tested 93.2% of lines against TestPilot's 66.9%, with a third of the requests but more tokens. Neither tool reported a bug. So rounds raise coverage a lot, and coverage alone does not find bugs." |

Step 6 describes the real run of 2026-12-18 (`run-20261218-165820-be26`), after the repair guard was added. Before the guard, a repair changed -1 to 101 and hid the bug (`run-20261218-135527-34ca`); if asked about limitations, say that the guard only blocks changes to the input, so a repair can still change the expected result. The row then says "Check this". Rehearse first and describe what your own run shows: a change to the code or the prompts gives new answers.

## If something goes wrong
| Symptom | Fix |
|---|---|
| "The run could not start" | Terminal 1 is not running: start `npm run api`. |
| Stuck on "Starting" for over a minute | Docker is still starting, or another run uses it. Wait, or switch to Plan B. |
| "Run did not finish" with a network error | Internet dropped. Plan B. |
| Quota message | The free daily limit is used. The rehearsed run is cached, so paste exactly the same code; or Plan B. |
