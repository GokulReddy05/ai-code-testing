import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startRun, waitForStop } from "./helpers";

test.describe("Verdicts and bug report", () => {
  test.beforeEach(async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
    await page.getByRole("link", { name: "View verdicts (3)" }).click();
    await expect(page.getByRole("heading", { name: "Verdicts", level: 1 })).toBeVisible();
  });

  test("each verdict shows its 3 votes, confidence and evidence", async ({ page }) => {
    for (const id of ["t3", "t4", "t8"]) {
      const card = page.getByTestId(`verdict-${id}`);
      await expect(card.getByRole("list", { name: "The three votes" }).getByRole("listitem")).toHaveCount(3);
      await expect(card).toContainText("Evidence:");
      await expect(card.getByTestId("vote-summary")).toContainText("confidence");
    }
    await expect(page.getByTestId("verdict-t3").getByTestId("verdict-word")).toHaveText("Code bug");
    await expect(page.getByTestId("verdict-t4").getByTestId("verdict-word")).toHaveText("Test bug");
    await expect(page.getByTestId("verdict-t8").getByTestId("vote-summary")).toContainText("votes split 1–1–1");
  });

  test("the side at fault is marked for screen readers too", async ({ page }) => {
    await expect(page.getByTestId("verdict-t3")).toContainText("The code did");
    await expect(page.getByTestId("verdict-t3").getByText("(at fault)")).toHaveCount(1);
    await expect(page.getByTestId("verdict-t8").getByText("(at fault)")).toHaveCount(0);
  });

  test("the code bug is in the bug report and exports as Markdown", async ({ page }) => {
    await expect(page.getByTestId("bug-report")).toContainText("rejects a negative discount");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export Markdown" }).click()]);
    expect(download.suggestedFilename()).toBe("bug-report-sample.md");
    const md = readFileSync(await download.path(), "utf8");
    expect(md).toContain("# Bug report: pricing.js");
    expect(md).toContain("**Actual:** returns 105");
  });

  test("showing the test code reveals it", async ({ page }) => {
    const card = page.getByTestId("verdict-t3");
    await card.getByRole("button", { name: "Show test code" }).click();
    await expect(card).toContainText("applyDiscount(100, -5)");
  });
});
