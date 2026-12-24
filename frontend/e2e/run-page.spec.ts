import { expect, test } from "@playwright/test";
import { openTab, startRun, waitForStop } from "./helpers";

test.describe("Run results: the answer first, then every test", () => {
  test.beforeEach(async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
  });

  test("opens with the result sentence and the counts", async ({ page }) => {
    await expect(page.getByTestId("result-sentence")).toContainText("Your code works in 10 of 11 conditions tested. 1 possible bug.");
    const counts = page.getByTestId("summary-row");
    await expect(counts).toContainText("Tests run11");
    await expect(counts).toContainText("Passed10");
    await expect(counts).toContainText("Failed1");
    await expect(page.getByTestId("coverage-summary")).toContainText("100% of lines");
  });

  test("the Test results table is a test report: test, input, expected, actual output, PASS/FAIL", async ({ page }) => {
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(11);
    await expect(page.getByTestId("report-summary")).toHaveText("11 tests · ✓ 10 passed · ✗ 1 failed");
    // A failure: the input, what the test expected, what the code actually gave, and FAIL.
    const t3 = page.getByTestId("test-t3");
    await expect(t3).toHaveAttribute("data-status", "possible-bug");
    await expect(t3.getByTestId("check-input")).toHaveText("applyDiscount(100, -5)");
    await expect(t3.getByTestId("check-expected")).toHaveText("throws /between 0 and 100/");
    await expect(t3.getByTestId("check-actual")).toHaveText("returns 105");
    await expect(t3.getByTestId("result-badge")).toHaveText("✗FAIL");
    // A pass: the actual output is the expected value (the passing check proves it).
    const t7 = page.getByTestId("test-t7");
    await expect(t7.getByTestId("check-input")).toHaveText("cartTotal([])");
    await expect(t7.getByTestId("check-actual")).toHaveText("✓ 0");
    await expect(t7.getByTestId("result-badge")).toHaveText("✓PASS");
    await expect(page.getByTestId("test-t4")).toContainText("test fixed once");
    await expect(page.getByTestId("group-applyDiscount").getByTestId("group-summary")).toHaveText("5 of 6 passed");
    await expect(page.getByTestId("group-cartTotal").getByTestId("group-summary")).toHaveText("3 of 3 passed");
    await page.getByRole("button", { name: "Failed 1" }).click();
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Passed 10" }).click();
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(10);
  });

  test("the first possible bug is on the first screen, and See the test opens its row", async ({ page }) => {
    const bug = page.getByTestId("first-bug");
    await expect(bug).toContainText("the test ran applyDiscount(100, -5).");
    await expect(bug).toContainText("but your code returned 105");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(bug).toBeInViewport({ ratio: 1 });
    // It opens even when a filter hides the failed tests.
    await page.getByRole("button", { name: "Passed 10" }).click();
    await bug.getByRole("button", { name: "See the test" }).click();
    await expect(page.getByTestId("test-t3")).toBeInViewport();
    await expect(page.getByTestId("test-detail")).toContainText("Possible bug in your code");
  });

  test("a row expands to expected vs. got, the fix, and the stack", async ({ page }) => {
    await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
    const detail = page.getByTestId("test-detail");
    await expect(detail.getByTestId("assertion")).toContainText("33.34");
    await expect(detail.getByTestId("assertion")).toContainText("33.33");
    await expect(detail).toContainText("How the test was fixed");
    await expect(detail.getByTestId("repair-history")).toContainText("toBe(33.34)");
    await expect(detail.getByTestId("repair-history")).toContainText("toBe(33.33)");
    await detail.getByText("Stack trace").click();
    await expect(detail).toContainText("pricing.test.js:15");
  });

  test("See it in Possible bugs jumps to that test on the Possible bugs tab", async ({ page }) => {
    await page.getByRole("button", { name: /rejects a negative discount/ }).click();
    await page.getByRole("button", { name: "See it in Possible bugs" }).click();
    await expect(page.getByRole("tab", { name: /^Possible bugs/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("bug-t3")).toBeInViewport();
  });

  test("Your code shows the code with the lines the tests ran", async ({ page }) => {
    await openTab(page, /^Your code/);
    const editor = page.getByTestId("editor");
    await expect(editor).toContainText("applyDiscount");
    await editor.locator(".cm-scroller").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(editor.locator(".cm-tt-cov-covered").filter({ visible: true }).first()).toBeVisible();
    await expect(editor.locator(".cm-tt-cov-missed").filter({ visible: true })).toHaveCount(0);
    await expect(page.getByTestId("editor-legend")).toBeVisible();
  });

  test("How the run went shows the coverage chart, the steps and the cost", async ({ page }) => {
    await openTab(page, /^How the run went/);
    await expect(page.getByTestId("coverage-line")).toContainText("100%");
    await expect(page.getByTestId("coverage-branch")).toContainText("100%");
    await expect(page.getByTestId("budget")).toContainText("13 AI calls");
  });
});

test("a failed test says why, in plain words and without opening it", async ({ page }) => {
  await startRun(page);
  await waitForStop(page);
  const why = page.getByTestId("test-results").getByTestId("why-failed");
  await expect(why).toHaveCount(1);
  await expect(why).toContainText("Why it failed: the test ran applyDiscount(100, -5).");
  await expect(why).toContainText("but your code returned 105");
});

test("a passing test whose expected result the AI changed asks the user to check it", async ({ page }) => {
  await startRun(page);
  await waitForStop(page);
  const notes = page.getByTestId("changed-expectation");
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0)).toContainText("the AI changed the expected result of applyDiscount(100, 66.666) from 33.34 to 33.33");
  await expect(notes.nth(1)).toContainText("from throws TypeError to NaN");
  // Only tests that were fixed carry the note: none is left when the failed ones are shown.
  await page.getByRole("button", { name: /^Failed/ }).click();
  await expect(notes).toHaveCount(0);
  await expect(page.getByTestId("test-results").getByTestId("why-failed")).toHaveCount(1);
});

test("the agent graph shows the six agents, which one works now, and where the run stopped", async ({ page }, info) => {
  await startRun(page);
  const graph = page.getByTestId("agent-graph");
  await expect(graph).toBeVisible();
  await expect(graph.locator("[data-agent]")).toHaveCount(7);
  // While the run is live, exactly one agent is marked as working, and the sentence says what it does.
  await expect(graph.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(page.getByTestId("agent-now")).toContainText("Now:");
  await waitForStop(page);
  await expect(graph.locator('[aria-current="step"]')).toHaveCount(0);
  await expect(graph.locator('[data-agent="end"]')).toBeVisible();
  await expect(graph.locator('[data-agent="end"]')).toHaveAttribute("data-state", "done");
  // Desktop draws the loop back to the analyzer; a phone says it in words.
  if (info.project.name === "desktop") await expect(page.getByTestId("loop-line")).toBeVisible();
  else await expect(graph.getByText("Then back to Read the code for the next round.")).toBeVisible();
});

test("every failed or changed test, and the run, say what to do next", async ({ page }) => {
  await startRun(page);
  await expect(page.getByTestId("next-step")).toContainText("What to do next: Wait");
  await waitForStop(page);
  await expect(page.getByTestId("first-bug")).toContainText("Why it failed:");
  const todo = page.getByTestId("test-results").getByTestId("what-to-do");
  // 1 possible bug + 2 tests whose expected result the AI changed.
  await expect(todo).toHaveCount(3);
  await page.getByRole("button", { name: /^Failed/ }).click();
  await expect(todo).toHaveCount(1);
  await expect(todo).toContainText("What to do: If applyDiscount(100, -5) should stop with an error matching /between 0 and 100/, fix your code");
});

test("Your code has no scrollbar of its own: scrolling the page reaches the last line", async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  await startRun(page);
  await waitForStop(page);
  await openTab(page, /^Your code/);
  const scroller = page.getByTestId("editor").locator(".cm-scroller");
  await expect(scroller).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  // CodeMirror draws lines as they come into view, so scroll until the bottom is reached.
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByTestId("editor").locator(".cm-line").last()).toBeInViewport({ timeout: 500 });
    await expect(page.getByTestId("editor-legend")).toBeInViewport({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
});

test("How the run went fills the content width on a wide screen", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "wide screens only");
  await page.setViewportSize({ width: 1920, height: 950 });
  await startRun(page);
  await waitForStop(page);
  await openTab(page, /^How the run went/);
  const right = async (id: string) => page.getByTestId(id).evaluate((el) => el.getBoundingClientRect().right);
  // 21px: the panel's padding and border.
  expect(Math.abs((await right("agent-graph")) - (await right("progress-panel")))).toBeLessThanOrEqual(22);
});

test("How the run went still fits after the window is made smaller", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "resizing a window is a desktop case");
  await startRun(page);
  await waitForStop(page);
  await openTab(page, /^How the run went/);
  for (const width of [1920, 1100, 768, 375]) {
    await page.setViewportSize({ width, height: 800 });
    // The chart measures itself, so give it a moment to follow the window.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
});
