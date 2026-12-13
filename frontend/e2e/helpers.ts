import { expect, type Page } from "@playwright/test";

/** The editor only appears once the page's JavaScript has loaded; clicking before that does nothing. */
export async function waitForReady(page: Page) {
  await expect(page.getByTestId("editor")).toContainText("applyDiscount");
}

/** Start the (mock) run from the New test run page; it opens the run's results page. */
export async function startRun(page: Page) {
  await page.goto("/new");
  await waitForReady(page);
  await page.getByRole("button", { name: "Start test run" }).click();
  await expect(page).toHaveURL(/\/runs\/sample$/);
}

/** Wait until the recorded run has finished. */
export async function waitForStop(page: Page) {
  await expect(page.getByTestId("run-heading")).toHaveText("Stopped: enough of the code was tested", { timeout: 30_000 });
}

export async function openTab(page: Page, name: RegExp) {
  await page.getByRole("tab", { name }).click();
}
