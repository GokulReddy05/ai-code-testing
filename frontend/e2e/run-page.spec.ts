import { expect, test } from "@playwright/test";
import { openTab, startRun, waitForStop } from "./helpers";

test.describe("Run results: the answer first, then every test", () => {
  test.beforeEach(async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
  });

  test("opens with the result sentence and the counts", async ({ page }) => {
    await expect(page.getByTestId("result-sentence")).toContainText("1 bug found in your code.");
    const counts = page.getByTestId("summary-row");
    await expect(counts).toContainText("Tests written11");
    await expect(counts).toContainText("Passed9");
    await expect(counts).toContainText("Failed2");
    await expect(counts).toContainText("Bugs in your code1");
    await expect(page.getByTestId("coverage-summary")).toContainText("100% of lines");
  });

  test("the Test results table lists every test with a plain result, and filters work", async ({ page }) => {
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(11);
    await expect(page.getByTestId("test-t3")).toHaveAttribute("data-status", "code-bug");
    await expect(page.getByTestId("test-t3")).toContainText("Bug in your code");
    await expect(page.getByTestId("test-t4")).toContainText("Passed after fixing a wrong test");
    await expect(page.getByTestId("test-t8")).toContainText("Needs your review");
    await page.getByRole("button", { name: "Bugs 1" }).click();
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Passed 9" }).click();
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(9);
  });

  test("a row expands to expected vs. got, the bug check, the fix, and the stack", async ({ page }) => {
    await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
    const detail = page.getByTestId("test-detail");
    await expect(detail.getByTestId("assertion")).toContainText("33.34");
    await expect(detail.getByTestId("assertion")).toContainText("33.33");
    await expect(detail).toContainText("the test was wrong");
    await expect(detail.getByTestId("repair-history")).toContainText("toBe(33.34)");
    await expect(detail.getByTestId("repair-history")).toContainText("toBe(33.33)");
    await detail.getByText("Stack trace").click();
    await expect(detail).toContainText("pricing.test.js:15");
  });

  test("See the full bug check jumps to that test on the Bug checks tab", async ({ page }) => {
    await page.getByRole("button", { name: /rejects a negative discount/ }).click();
    await page.getByRole("button", { name: "See the full bug check" }).click();
    await expect(page.getByRole("tab", { name: /^Bug checks/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("verdict-t3")).toBeInViewport();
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
