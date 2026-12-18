import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { openTab, startRun, waitForStop } from "./helpers";

test.describe("Possible bugs tab: tests still failing after 2 fixes, and the bug report", () => {
  test.beforeEach(async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
    await openTab(page, /^Possible bugs/);
  });

  test("lists each possible bug with expected vs. got and the fixes tried", async ({ page }) => {
    const card = page.getByTestId("bug-t3");
    await expect(card).toContainText("rejects a negative discount");
    await expect(card).toContainText("throws RangeError");
    await expect(card).toContainText("returns 105");
    await expect(card.getByTestId("repair-summary")).toHaveText("The AI tried to fix the test 2 times and it still failed.");
    await expect(page.locator('[data-testid^="bug-t"]')).toHaveCount(1);
  });

  test("the bug report exports as Markdown", async ({ page }) => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download bug report" }).click()]);
    expect(download.suggestedFilename()).toBe("bug-report-sample.md");
    const md = readFileSync(await download.path(), "utf8");
    expect(md).toContain("rejects a negative discount");
    expect(md).toContain("**Actual:** returns 105");
  });
});
