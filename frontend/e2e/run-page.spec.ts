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
    await expect(counts).toContainText("Conditions tested11");
    await expect(counts).toContainText("Works10");
    await expect(counts).toContainText("Doesn't work1");
    await expect(page.getByTestId("coverage-summary")).toContainText("100% of lines");
  });

  test("the Test results table lists every test with a plain result, and filters work", async ({ page }) => {
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(11);
    await expect(page.getByTestId("test-t3")).toHaveAttribute("data-status", "possible-bug");
    await expect(page.getByTestId("test-t3")).toContainText("Doesn't work");
    await expect(page.getByTestId("group-applyDiscount").getByTestId("group-summary")).toHaveText("works in 5 of 6 conditions");
    await expect(page.getByTestId("group-cartTotal").getByTestId("group-summary")).toHaveText("works in all 3 conditions");
    // Every row says what it checked: the input and the expected result.
    await expect(page.getByTestId("test-t3").getByTestId("checks")).toContainText("applyDiscount(100, -5) → throws /between 0 and 100/ · got returns 105");
    await expect(page.getByTestId("test-t7").getByTestId("checks")).toContainText("cartTotal([]) → 0");
    await expect(page.getByTestId("test-t4")).toContainText("Works (the test was fixed)");
    await expect(page.getByTestId("test-t8")).toContainText("Works (the test was fixed)");
    await page.getByRole("button", { name: "Doesn't work 1" }).click();
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Works 10" }).click();
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(10);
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
