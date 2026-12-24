# TestingTool — UI Design

The user approved this design on 2026-12-12. It came from the frontend-design skill's planning step. The UI build (Dec 15–17) follows it exactly. Any change goes back through this file first.

## 1. Brief

- **Subject:** a tool that writes tests for code and, when a test fails, decides who is at fault: the test or the code.
- **Audience:** developers, plus the examiners and reviewers at the demo.
- **Main job:** watch the loop work, then trust or question each verdict.
- **Everyday terms:** diffs, an assertion's "expected vs. received", coverage marks in the editor margin, a judge weighing two sides.

## 2. Tokens (Tailwind v4 `@theme`)

### Colour
| Token | Hex | Role |
|---|---|---|
| `paper` | `#F4F6F8` | Page background (cool grey, not cream) |
| `ink` | `#18222D` | Text (blue-slate, not a tinted black) |
| `rule` | `#D3DAE0` | Dividers, outlines |
| `cobalt` | `#2853C2` | The **test** side, test bugs, the main action |
| `carmine` | `#B0203F` | The **code** side, code bugs |
| `ochre` | `#8F6400` | `unsure` |
| `teal` | `#00897B` | **Chart only:** coverage of branches. Added in the build because ink failed the dataviz chroma check as a data series; cobalt + teal passes the validator. |

- Passed tests are shown in `ink` with a check mark. There is no default green.
- A failed test takes the colour of its verdict, so colour always means **who is at fault**.
- Every colour must meet WCAG AA contrast on `paper`.

### Type
- **IBM Plex Sans** for the interface. Numbers use fixed-width digits (`tabular-nums`).
- **IBM Plex Mono** for code only, never for labels or numbers.

**Scale** (ratio 1.25, base 15px):

| Size | Used for |
|---|---|
| 12 | captions |
| 15 | body |
| 19 | section headings |
| 23 | page headings |
| 29 | verdict word |
| 36 | coverage number |

### Shape
| Element | Corner rounding |
|---|---|
| inputs | 2px |
| panels | 6px |
| the editor | 0 |

No shadows anywhere.

## 3. Screens

### New run: the editor is the main element (LeetCode style)
```
┌───────────────────────────────────────────────────────────────┐
│ TestingTool                                   Runs   About        │
├─────────────────────────────────────────┬─────────────────────┤
│ [Paste code]  [Git repository]          │ Test types          │
│ ┌─────────────────────────────────────┐ │ [x] Unit  [x] API   │
│ │ 1  export function applyDiscount(   │ │                     │
│ │ 2    price, pct) {                  │ │ Stop when           │
│ │      (CodeMirror, ~70% width,       │ │ coverage ≥ [90] %   │
│ │       full height)                  │ │ or after [6] rounds │
│ │                                     │ │                     │
│ └─────────────────────────────────────┘ │ [ Start run ]       │
│ File name: pricing.js                   │                     │
├─────────────────────────────────────────┴─────────────────────┤
│ Free-tier Gemini: Google may use what you submit to improve   │
│ its products. Don't paste private or company code.            │
└───────────────────────────────────────────────────────────────┘
```
- **Git repository tab:** URL, branch (optional), file path. The URL is checked before "Start run" is enabled.
- **Phone width:** the settings move under the editor.

### Live run view
```
┌───────────────┬──────────────────────────────────────────────┐
│ Round 2 of ≤6 │  Coverage   84% lines      71% branches      │
│               │  ┌───────────────────────────────── 90% ───┐ │
│ 1 Analyze     │  │      ●───────●                          │ │
│ 2 Generate    │  │  ●───╯                                  │ │
│ 3 Execute     │  └─────────────────────────────────────────┘ │
│ 4 Oracle 0:12 │  Tests (14)                                  │
│ 5 Measure     │  ✓ applies 10% discount           passed     │
│ 6 Decide      │  ● rejects negative pct           code bug   │
│               │  ● rounds to 2 decimals  test bug, repaired  │
│ Round 1 done  │  ◌ handles NaN                    unsure     │
│ 41 calls      │  [ View verdicts ]                           │
└───────────────┴──────────────────────────────────────────────┘
```
- The step list is numbered because it really is a sequence.
- The current step shows a running timer.
- Finished steps show the time they took.
- When the run ends, the stop reason replaces the round header, for example "Stopped: coverage reached 90%".

### Verdicts & bug report: the one bold element
```
┌──────────────────────────────────────────────────────────────┐
│ rejects negative pct                                         │
│                                                              │
│  The test expects        Intent says            The code did │
│  throws RangeError  ◀──  "pct must be 0–100;  ──▶  returns   │
│                          throws otherwise"         105.0     │
│                                                              │
│              Code bug                                        │
│              ▮ ▮ ▯   2 of 3 votes, confidence 0.82           │
│                                                              │
│  Evidence: JSDoc @throws RangeError when pct < 0; the code   │
│  has no bounds check.                                        │
│  ▸ Test code   ▸ Intent spec   ▸ Function signature          │
└──────────────────────────────────────────────────────────────┘
  Bug report (1)                                [ Export Markdown ]
```
- The intent column sits in the middle, as the judge.
- The column at fault gets its colour (`carmine` for code, `cobalt` for test) and a heavier divider line.
- The other column stays quiet.
- `unsure` keeps both sides quiet and marks the verdict in `ochre`.

## 3a. Workspace revision (2026-12-12, after the user's first look)

The user's feedback after opening the first version:
- **Don't leave the code** when a run starts.
- **Show the generated tests.**
- **Show where it went wrong.**

The three screens become **one LeetCode-style workspace at `/`**. The run lives in the query string (`/?run=…`), so starting one never navigates away.

```
┌──────────────────────────────────────┬───────────────────────────────┐
│ [Paste code] [Git repository]  [Start run] │ Stopped: coverage reached target │
│ ┌──────────────────────────────────┐ │ [Progress] [Tests] [Bugs]     │
│ │▮ 9  if (pct > 100) throw …   ◆2  │ │ ─────────────────────────────  │
│ │▮10  return Math.round(…)     ◆1  │ │ Tests › rounds to 2 decimals  │
│ │▮18  return items.reduce(…)       │ │ Expected (test)  Actual       │
│ │◧23  if (amount < 0) return …     │ │ 33.34            33.33        │
│ │▯24  return "₹" + …               │ │ Repair 1: fixed               │
│ └──────────────────────────────────┘ │ - toBe(33.34)  + toBe(33.33)  │
│ ▮ ran  ◧ a branch didn't  ▯ never ran │ [Highlight covered lines]     │
│ ◆ most suspicious                    │                               │
└──────────────────────────────────────┴───────────────────────────────┘
```

**Left: the editor stays.**
- It is read-only during a run. "Edit code" leaves the run and returns to editing.
- **Gutter coverage** is shown by shape, not colour: solid bar = ran; half bar = ran, but a branch didn't; outline = never ran.
- **Suspicious lines** get a carmine ◆ with the rank number and a faint carmine line tint. Carmine is the code side.
- **The selected test's lines** get a faint cobalt tint. Cobalt is the test side.
- **A focused line** (clicked in Bugs) is scrolled into view and gets a stronger left rule.

**Right: the panel.**
- **Before a run:** settings and the privacy note.
- **During and after a run:** tabs.
  - **Progress:** the timeline, the chart, calls and tokens.
  - **Tests:** grouped by round. Opening one shows its code, expected vs. actual, a collapsed stack trace, the verdict, the repair history before and after, and "Highlight covered lines".
  - **Bugs:** the verdict face-offs. Code bugs also list the **most suspicious lines** (Ochiai), with a plain note that a missing check shows up as the lines around it.

**Copy:**
- The UI says "most suspicious lines", never "the bug is here".
- Expected and actual stay neutral (ink) until a verdict assigns blame.

### Removed, and the UI is frozen (2026-12-12, late)
- The user found two features unwanted, and both are removed:
  - "highlight covered lines" (the cobalt line tint)
  - the suspicious-line ◆ markers and lists (Ochiai)
- Fault localization stays in the backend only, as evaluation data.
- **The UI was frozen** (lifted once on 2026-12-13, see 3b). The only UI work left is switching it from the example run to the real API (`NEXT_PUBLIC_DATA=api`).
- The time goes into the research core: generator, oracle, loop, and BugsJS results.

## 3b. App shell revision (2026-12-13, user request: "neat like a professional app, understandable to someone used to Slack or Jira")

The freeze is lifted for this one revision. Behaviour stays the same (paste or Git URL, live run, tests, verdicts); only the frame and density change.

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ TestingTool  │ Runs / pricing.js                 [Edit code]            │
│              │ ● Finished   Stopped: coverage reached the target        │
│ [+ New run]  ├──────────────────────────────────────────────────────────┤
│              │ Lines 100%  Branches 100%  Tests 8 of 9 passed  Bugs 1  …│
│ Recent runs  ├───────────────────────────┬──────────────────────────────┤
│ ● pricing.js │  code editor              │ [Progress] [Tests 9] [Bugs 1]│
│   1 bug      │                           │  table: status, test, round, │
│ ✓ utils.js   │                           │  result; a row opens detail  │
│ ──────────── │                           │                              │
│ AI calls     │                           │                              │
│ 182 left     │                           │                              │
└──────────────┴───────────────────────────┴──────────────────────────────┘
```

- **Sidebar** (`ink` background, light text): product name, **New run**, **Recent runs** (from `GET /api/runs`; each row has a status mark and one short fact: "1 bug", "all passed", "running", "failed"), and today's AI calls left at the bottom. On narrow screens it becomes a top bar with a menu button.
- **Top bar:** breadcrumb (Runs / file name), a **status pill** (mark + word: Running, Finished, Failed) next to the stop sentence, and the page actions on the right.
- **Summary row:** five fields in one line, label above value, like issue fields: Lines, Branches, Tests (passed of total), Bugs found, Rounds. No big-number cards.
- **Tests tab:** a table per round (status, test, result). Clicking a row opens the detail in place, with "All tests" to go back.
- **Density:** base 14px. New scale 12 / 14 / 16 / 20 / 24 / 28 (same token names: caption, body, section, page, verdict, figure).
- **New token:** `surface` `#FFFFFF` for panels, the table and the editor; `sidebar-text` `#C9D3DD` for secondary sidebar text (7.6:1 on ink).
- **Rejected:** a white sidebar with blue accents (that is Jira's own look) and a card grid of stats (the SaaS kit). Colour still means only blame.
- The Git URL must start with `https://`: the API only clones https URLs.

## 3c. Pages a first-time user understands (2026-12-13, replaces the one-page workspace)

The user found 3b still confusing: a newcomer must see what the app does and where each piece is, as when opening Jira; the tests and which passed or failed must be up front. No login. Separate pages replace the LeetCode one-page rule.

| Page | Route | Says at the top | Main content |
|---|---|---|---|
| Home | `/` | "Test your code" + what TestingTool does | How it works (3 numbered steps, a real sequence), **New test run**, recent runs table |
| New test run | `/new` | "Paste a file or give a GitHub link…" | Source tabs, editor or Git form, settings, **Start test run** |
| Run results | `/runs/[id]` | file name, status pill, one result sentence | counts, then tabs: **Test results** (default), Bugs found, Your code, How the run went |
| All runs | `/runs` | "Every test run, newest first" | table: file, source, status, passed/failed, bugs, code tested, started |

- **Result sentence first:** "1 bug found in your code." (carmine) / "All 9 tests passed. No bugs found." / "No bugs found. 1 result needs your review." / "Running: round 2 of up to 6."
- **Test results table:** filters All / Passed / Failed / Bugs with counts; columns Result, Test, Type, Round; a row expands in place to: what the test expected, what your code did, the bug check's answer and reason, the test code, and the fix made to a wrong test.
- **Plain words:** oracle → "bug check"; code bug → "Bug in your code"; test bug → "Wrong test" ("fixed" or "removed"); unsure → "Needs your review"; intent → "The docs say"; coverage → "Code tested" (lines / decisions).
- **Sidebar:** Home, New test run, All runs (current page marked), then recent runs.
- **No settings on New test run** (user, 2026-12-13): the system decides. It writes unit tests for every function and API tests for every route it finds, and stops by the fixed research rules (90% of lines and decisions tested, no gain for 2 rounds, or 6 rounds). The page says this in a short "What the run will do" note instead of checkboxes and number fields.
- The run page's code tab needs the code after a reload: the API saves it and serves `GET /api/runs/:id/source`.

## 3d. No oracle: possible bugs (2026-12-18, replaces the verdict parts of 1–3c)

The user removed the oracle on 2026-12-18; the loop is now a LangGraph agent graph. There are no verdicts, votes or "unsure" any more. Where this file says verdict, bug check, test bug or unsure elsewhere, this section wins.

- **How a failure is handled:** the Repairer agent fixes a failing test, at most twice. A test that passes after a fix is "Passed after fixing the test". A test that still fails after the second fix is a **possible bug in your code** (carmine), kept and re-run every round.
- **Statuses:** Not run yet · Passed · Failed, fixing the test · Passed after fixing the test · Possible bug in your code.
- **Run page tabs:** Test results (default), **Possible bugs**, Your code, How the run went. The Possible bugs tab lists each one as a card: what the test expected, what your code gave, the two fixes that were tried (a fix that changed the input being tested is shown as "Rejected", with the input it changed), the test code and the failure output; then "Download bug report".
- **Result sentence:** "2 possible bugs found in your code." (carmine) / "All 9 tests passed. No bugs found." / "Running: round 2 of up to 6."
- **Step names:** Read the code · Write tests · Run tests · Fix failing tests · Measure code tested · Stop or go on (one per LangGraph agent: analyzer, test_writer, runner, repairer, measure, decide).
- **Colour:** carmine = possible bug in the code; ink = everything else. Cobalt stays the main-action colour; ochre is no longer used. The vote animation is gone, so the UI has no self-running motion.

## 3e. Works / doesn't work, per function and condition (2026-12-18, refines 3d)

The user's goal: paste or pull any code, and see **whether it works under different conditions**. Each test is one condition.

- **Result sentence:** "Your code works in 10 of 11 conditions tested." plus, when some fail, "1 possible bug." (carmine). While running: "Running: round 2 of up to 6."
- **Counts row:** Conditions tested · Works · Doesn't work (carmine when > 0) · Code tested.
- **Test results tab, grouped by function:** one block per function or route (from the test's `targets`), headed "`applyDiscount` works in 3 of 4 conditions". Each row is one condition (the test name) with its result. Filters: All / Works / Doesn't work.
- **What it checks, in every row:** under the condition's name, the checks the test makes, read from its code: `format(1024 ** 5)` → `"1PB"`, `parse("abc")` → `null`, `applyDiscount(100, -5)` → throws `RangeError`, `GET /users` → `200`. The user sees the input and the expected result without opening the code.
- **Statuses:** Works · Works (the test was fixed) · Doesn't work (possible bug) · Checking… (failed, being fixed) · Not run yet. Broken tests (they crashed by themselves after 2 fixes and never tested the code) are not conditions: they are left out of the counts and of the Test results tab; "How the run went" says in one line how many were removed. If every test was broken, the result reads "Nothing was tested: the tests the AI wrote did not work."

- **Could not run:** when the test file cannot load the code (a missing module, a database client that needs setup), its tests show "! Could not run" with the error, are not counted as conditions, and the result reads "Nothing was tested: the tests could not load your code." (never "works" or "no bugs"). Two such rounds in a row end the run with the reason. In the run lists such a run reads "! Nothing tested".

## 3f. Test report table (2026-12-18, replaces the row layout of 3e)

The user's words: "after testing it should clearly show what test it generated and what output it got and whether it is success or failure." The Test results tab is a test report, like Jest or JUnit output:

- **Toolbar:** "16 tests · 16 passed · 0 failed" filters: All / Passed / Failed.
- **Columns:** # · Test (name; "test fixed once" note when repaired) · Input · Expected · Actual output · Result.
- **One line per check:** a test with 2 assertions shows 2 aligned lines in Input / Expected / Actual.
- **Actual output:** for a failure, what the code gave (from the runner); for a passing equality check, the same value as expected (a pass proves it), marked ✓; for a check whose exact value is unknown ("not X", "truthy"), "as expected". A test that never ran shows its error.
- **Result badge:** PASS (ink outline, ✓) · FAIL (carmine fill, ✗, these are the possible bugs) · CHECKING (failed, being fixed) · NOT RUN (muted) · WAITING.
- Grouped by function with a group header ("format(): 7 passed of 7"). Click a row to open the full test code, the repair history and the stack trace.
- Phone: each row stacks as name, badge, then Input / Expected / Actual as labelled lines.

## 3g. Why it failed (2026-12-18, adds to 3f)

The user's words: "for failed tests it is not showing the reason it failed and it is confusing to understand what it ran and why it failed."

- **Every failed row is followed by one plain sentence, visible without a click:** "Why it failed: the test ran `shippingCost(500)`. It should give `0`, but your code gave `40`."
- The sentence always has three parts: what ran, what should have happened, what happened instead. No raw runner text ("Missing expected exception") when a plain sentence is possible.
- **It says where the fault lies:** "Your code stopped with an error in `cart.js`: …" when the code crashed; "the test itself broke before it could check your code: …" when the test did.
- The Possible bugs card opens with the same sentence. While a test is being fixed, it adds "The AI is now checking whether the test is wrong."
- **A passing test whose expected result the AI changed says so,** in the same place with a grey edge: "Check this: the AI changed the expected result of `shippingCost(500)` from `0` to `40` to make this test pass. If `0` was right, your code has a bug." A fix that changed only the set-up shows no warning.
- Fixed rules (`frontend/lib/why-failed.ts`), no AI. The raw error and the stack trace stay in the opened row.

## 3h. Agent graph (2026-12-24, adds to the run page)

The loop is a LangGraph graph of six agents; the page must show that it is a loop, and which agent works now. It also serves as the paper's agent-graph figure.

```
 Round 2 of up to 6
 ┌────────────┐   ┌────────────┐   ┌────────────┐   ┌────────────┐   ┌────────────┐   ┌────────────┐
 │Read the    │ ▸ │Write tests │ ▸ │Run tests   │ ▸ │Fix failing │ ▸ │Measure code│ ▸ │Stop or     │ ▸ Stop
 │code        │   │            │   │            │   │tests       │   │tested      │   │go on       │
 │analyzer    │   │test_writer │   │runner      │   │repairer    │   │measure     │   │decide      │
 └────────────┘   └────────────┘   └━━━━━━━━━━━━┘   └────────────┘   └────────────┘   └────────────┘
       ▲                                                                                    │
       └──────────────────────────────── next round ────────────────────────────────────────┘
 Now: Run tests. The tests the AI wrote run in an isolated container; nothing runs on your computer.
```

- **Where:** directly under the result sentence, on every tab, so the user never has to look for it.
- **Each node:** the plain step name (body) with the agent name under it (caption, mono: it is a name in the code).
- **State:** the running node has a cobalt border and "in progress" for screen readers; done nodes in this round are ink; nodes not reached yet are muted. A run that failed marks its node carmine ("stopped here").
- **The loop:** a line from Stop or go on back to Read the code, labelled "next round". The **Stop** end shows the stop reason when the run ends ("Stopped: enough of the code was tested").
- **"Now:" sentence:** one line saying what the running agent does, in plain words. Fixed text per step, no AI.
- **Phone:** the nodes stack in a vertical list; the loop line becomes the sentence "Then back to Read the code for the next round."
- No motion: the highlight moves when the event arrives, without animation.

## 3i. What to do (2026-12-24, adds to 3g)

The user's words: "when the test cases run we should be able to understand what it ran and what was the result and what should we do."

- **Every row note has three parts:** what ran (Input column + "Why it failed"), the result (Result badge + Actual output), and **"What to do:"**, one plain action:
  - Possible bug: "If `0` is the right result for `shippingCost(500)`, fix your code; the test stays as a check. If it is not, ignore this test."
  - Being fixed: "Nothing yet: wait for the AI's fix."
  - Could not run: "Make the file loadable on its own (install or fake the missing module), then run again."
  - Expected result changed by the AI: "Decide which result is right. If `0` was, fix your code."
- **Run level:** under the result sentence, one "What to do next" line: possible bugs → "Read the N failed tests below, starting with the first."; all passed → "Nothing to fix. N% of lines were tested; the rest has no tests yet."; running → "Wait: results fill in as each round finishes."; nothing tested → how to make the code loadable.
- Fixed rules (`frontend/lib/what-to-do.ts`), no AI.

## 3j. The bug first (2026-12-24, changes 3i and Home)

A reader must see the bug without scrolling past the graph.

```
| Your code works in 8 of 9 conditions tested. 1 possible bug.
| Why it failed: the test sent GET /users/99999. The response should be 404, but your code answered 200 "OK".   See the test
 [ agent graph, 3h ]
 [ Tests run | Passed | Failed | Code tested ]
```

- **Two lines at the top:** the result sentence, then the "Why it failed" sentence (3g) of the first possible bug, in place of "What to do next". A large red "should give / your code gave" box was tried here and rejected as too much (user, 2026-12-24). What to do stays on the test's row.
- **"See the test"** opens that test's row, whatever filter is set. With more than one bug, "See N more possible bugs" opens the Possible bugs tab.
- **The middle stays as it was** (user, 2026-12-24): the full agent graph, then the four count boxes, always open. A version that closed them to one line each was tried and rejected. The stop reason stands only in the graph.
- **Home** is the header and the recent runs only (user, 2026-12-24). The three "How it works" cards, and the worked example that briefly replaced them, are removed.

- **New test run** no longer shows the free-tier Gemini privacy note (user, 2026-12-24); the `ochre` token went with it.

## 4. Principles

1. **Colour means blame.** Cobalt means the test was wrong, carmine means the code, ochre means the oracle isn't sure. No colour is used just for decoration.
2. **One moment of motion.** When a verdict comes in, the three votes appear one at a time, then the verdict settles. Nothing else animates on its own. With reduced motion turned on, everything appears at once.
3. **Text says what happens.**
   - "Start run" leads to "Run started".
   - Errors say what went wrong and how to fix it.
   - An empty verdict list says what to do: "No failing tests yet. Verdicts appear here when a test fails."
4. **Regions, not a pile of cards.** Dividers and alignment separate the areas. Text is left-aligned. Lines stay under 80 characters.

## 5. Generic defaults rejected

| First instinct | Problem | Chosen instead |
|---|---|---|
| Dark IDE theme, neon-green accent | Generic "dark + acid accent" look | Light `paper`, Monaco theme built from the tokens |
| Red for failed, green for passed | The default, and it doesn't say who is at fault | Failed tests take the verdict's colour, passed is ink with a check |
| Identical rounded cards with shadows | The "SaaS card kit" | Dividers, three radii chosen by role, no shadows |
| ALL-CAPS monospace labels | Template chrome | Sentence case, monospace only inside code |
| `→` on buttons, `·` separators | Template tells | Plain button text, separate fields |

## 6. Quality floor

- Works down to 375px wide with no sideways scrolling.
- One vertical scroll for the page's content (2026-12-24): the Your code view is as tall as its code, so the page's own scrollbar reaches the last line. The New test run code box grows with its code too, with the file name above it. Only the sidebar's run list scrolls by itself, and its scrollbar is `sidebar-text` so it can be seen.
- Panels fill the content width (2026-12-24): the side margin is 12px (16px on a phone), with no empty right half on a wide screen. How the run went puts the chart and the steps side by side from 1280px; the failure notes and the GitHub form are as wide as their panel.
- Visible keyboard focus. A whole run can be done with the keyboard alone.
- Respects `prefers-reduced-motion`.
- The `@axe-core/playwright` scan finds no serious problems.
- The coverage chart follows the `dataviz` skill:
  - `cobalt` for lines and `teal` for branches (validated pair)
  - the target drawn as a solid ink reference line (the skill forbids dashed rules)
  - a hover tooltip, plus a table for screen readers

## 7. Build notes (Dec 12)

- **Editor: CodeMirror 6 instead of Monaco.**
  - Monaco downloads itself from a CDN by default, and bundling it locally in Next.js needs web-worker setup. CodeMirror is bundled with the app, works offline, and is lighter.
  - The editor is monochrome: syntax is shown with weight and italics, because colour only means blame.
  - `Tab` moves focus out of the editor, so keyboard users can't get trapped inside it.
- **Tailwind `@source "./runs"`:** automatic class detection skipped the `app/runs/[id]` route folders.
- **`.gitignore`:** `runs/` became `/runs/`. The old rule also hid `frontend/app/runs/` from git and from Tailwind.
