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

**Plan B** (no Docker or no internet): stop terminal 2, run `npm run dev:web` (without `NEXT_PUBLIC_DATA=api`). The app replays a recorded run of the same example; say "this is a recorded run of the same code".

## The script

| Step | Click | Say |
|---|---|---|
| 1 | **Home** | "TestingTool writes tests for your code, runs them safely, and tells you which failures are real bugs. Three steps: the AI writes tests, they run in a sandbox, and every failure is checked." |
| 2 | **New test run** | "I paste a file, or I could give a GitHub link. There is nothing to configure: it writes unit tests for functions and API tests for routes, and stops by fixed rules." |
| 3 | Point at line 9 of `pricing.js` | "The comment promises a RangeError if the discount is outside 0 to 100, but the code only checks above 100. That is a planted bug; let's see if the tool finds it without being told." |
| 4 | **Start test run** | "It works in rounds. Each round: write tests, run them in Docker, check the failures, measure how much code is tested." (about 30–60 s) |
| 5 | Result line | "**1 bug found in your code.** 8 of 9 tests passed, 100% of lines tested." |
| 6 | Expand the red row | "The test expected a RangeError for a negative discount; the code returned a price. The bug check read only the documentation, never the code, and 3 of 3 checks agreed: bug in the code. The test is kept as proof." |
| 7 | **Bug checks** tab | "Here is the full reasoning: what the test expected, what the docs say, what the code did." |
| 8 | **Your code** tab | "And which lines the tests ran." |

## If something goes wrong
| Symptom | Fix |
|---|---|
| "The run could not start" | Terminal 1 is not running: start `npm run api`. |
| Stuck on "Starting" for over a minute | Docker is still starting, or another run uses it. Wait, or switch to Plan B. |
| "Run did not finish" with a network error | Internet dropped. Plan B. |
| Quota message | The free daily limit is used. The rehearsed run is cached, so paste exactly the same code; or Plan B. |
