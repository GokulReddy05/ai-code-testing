import { expect, type Page } from "@playwright/test";

/** The editor only appears once the page's JavaScript has loaded; clicking before that does nothing. */
export async function waitForReady(page: Page) {
  await expect(page.getByTestId("editor")).toContainText("applyDiscount");
}

/** Start the (mock) run from the workspace. The page must NOT navigate: same path, run id in the query. */
export async function startRun(page: Page) {
  await page.goto("/");
  await waitForReady(page);
  await page.getByRole("button", { name: "Start run" }).click();
  await expect(page).toHaveURL(/\/\?run=sample$/);
}

/** Wait until the recorded run has finished. */
export async function waitForStop(page: Page) {
  await expect(page.getByTestId("run-heading")).toHaveText("Stopped: coverage reached the target", { timeout: 30_000 });
}

export async function openTab(page: Page, name: RegExp) {
  await page.getByRole("tab", { name }).click();
}
