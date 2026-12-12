import { expect, test } from "@playwright/test";
import { startRun, waitForStop } from "./helpers";

test.describe("Live run", () => {
  test("the timeline moves through every step of round 1 in order", async ({ page }) => {
    // Record which step is current every time the timeline changes.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __steps: string[] }).__steps = seen;
      new MutationObserver(() => {
        const cur = document.querySelector('ol[aria-label="Round 1 steps"] li[aria-current="step"]');
        const step = cur?.getAttribute("data-step");
        if (step && seen.at(-1) !== step) seen.push(step);
      }).observe(document, { subtree: true, attributes: true, childList: true });
    });
    await startRun(page);
    await expect(page.getByTestId("run-heading")).toHaveText("Round 2 of up to 6", { timeout: 30_000 });
    const steps = await page.evaluate(() => (window as unknown as { __steps: string[] }).__steps);
    expect(steps).toEqual(["analyze", "generate", "execute", "oracle", "measure", "decide"]);
  });

  test("ends with the stop reason, final coverage and every test's status", async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
    await expect(page.getByTestId("coverage-line")).toContainText("94%");
    await expect(page.getByTestId("coverage-branch")).toContainText("91.7%");
    await expect(page.getByTestId("test-t3")).toHaveAttribute("data-status", "code-bug");
    await expect(page.getByTestId("test-t4")).toContainText("test bug, repaired");
    await expect(page.getByTestId("test-t8")).toContainText("unsure");
    await expect(page.getByTestId("budget")).toContainText("13 AI calls");
    await expect(page.getByRole("table")).toContainText("94%"); // screen-reader table behind the chart
  });
});
