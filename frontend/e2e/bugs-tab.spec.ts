import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { openTab, startRun, waitForStop } from "./helpers";

test.describe("Bug checks tab: verdicts and the bug report", () => {
  test.beforeEach(async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
    await openTab(page, /^Bug checks/);
  });

  test("each verdict shows its 3 votes, confidence and evidence", async ({ page }) => {
    for (const id of ["t3", "t4", "t8"]) {
      const card = page.getByTestId(`verdict-${id}`);
      await expect(card.getByRole("list", { name: "The three votes" }).getByRole("listitem")).toHaveCount(3);
      await expect(card).toContainText("Why:");
    }
    await expect(page.getByTestId("verdict-t3").getByTestId("verdict-word")).toHaveText("Bug in your code");
    await expect(page.getByTestId("verdict-t8").getByTestId("vote-summary")).toContainText("votes split 1–1–1");
  });

  test("the bug report exports as Markdown", async ({ page }) => {
    await expect(page.getByTestId("bug-report")).toContainText("rejects a negative discount");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download bug report" }).click()]);
    expect(download.suggestedFilename()).toBe("bug-report-sample.md");
    const md = readFileSync(await download.path(), "utf8");
    expect(md).toContain("**Actual:** returns 105");
  });
});
