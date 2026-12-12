import { expect, test } from "@playwright/test";
import { openTab, startRun, waitForStop } from "./helpers";

test.describe("Tests tab: what was generated and what went wrong", () => {
  test.beforeEach(async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
    await openTab(page, /^Tests/);
  });

  test("lists every generated test, grouped by round, with its status", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Round 1" })).toBeVisible();
    await expect(page.getByTestId("test-t3")).toHaveAttribute("data-status", "code-bug");
    await expect(page.getByTestId("test-t4")).toContainText("test bug, repaired");
    await expect(page.getByTestId("test-t8")).toContainText("unsure");
    await expect(page.locator('[data-testid^="test-t"]')).toHaveCount(11);
  });

  test("a test's detail shows code, expected vs. actual, stack and repair history", async ({ page }) => {
    await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
    const detail = page.getByTestId("test-detail");
    await expect(detail.getByTestId("assertion")).toContainText("33.34");
    await expect(detail.getByTestId("assertion")).toContainText("33.33");
    await expect(detail.getByTestId("repair-history")).toContainText("toBe(33.34)");
    await expect(detail.getByTestId("repair-history")).toContainText("toBe(33.33)");
    await detail.getByText("Stack trace").click();
    await expect(detail).toContainText("pricing.test.js:15");
  });

  test("Open in Bugs jumps to that test's verdict", async ({ page }) => {
    await page.getByRole("button", { name: /rejects a negative discount/ }).click();
    await page.getByRole("button", { name: "Open in Bugs" }).click();
    await expect(page.getByRole("tab", { name: /^Bugs/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("verdict-t3")).toBeInViewport();
  });
});
