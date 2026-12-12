import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openTab, startRun, waitForReady, waitForStop } from "./helpers";

async function expectNoSeriousAxeIssues(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  const serious = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.help} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("Accessibility and layout", () => {
  test("every workspace state passes the axe scan with no sideways scroll", async ({ page }) => {
    await page.goto("/");
    await waitForReady(page);
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);

    await page.getByRole("button", { name: "Start run" }).click();
    await waitForStop(page);
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);

    await openTab(page, /^Tests/);
    await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);

    await openTab(page, /^Bugs/);
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);
  });

  test("a run can be started and its tabs switched with the keyboard alone", async ({ page }) => {
    await page.goto("/");
    await waitForReady(page);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if ((await page.evaluate(() => document.activeElement?.textContent ?? "")) === "Start run") break;
    }
    await expect(page.getByRole("button", { name: "Start run" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\?run=sample$/);
    await page.getByRole("tab", { name: "Progress" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /^Tests/ })).toHaveAttribute("aria-selected", "true");
  });

  test("on desktop the editor and the run panel sit side by side", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "two columns only on wide screens");
    await startRun(page);
    const editor = await page.getByTestId("editor-pane").boundingBox();
    const panel = await page.getByTestId("side-panel").boundingBox();
    expect(panel!.x).toBeGreaterThan(editor!.x + editor!.width - 10);
    expect(Math.abs(panel!.y - editor!.y)).toBeLessThan(60);
  });
});

test("screenshots of each workspace state for design review", async ({ page }, info) => {
  const dir = `test-results/screens/${info.project.name}`;
  await page.goto("/");
  await waitForReady(page);
  await page.screenshot({ path: `${dir}/1-before-run.png`, fullPage: true });
  await page.getByRole("button", { name: "Start run" }).click();
  await waitForStop(page);
  await page.screenshot({ path: `${dir}/2-progress.png`, fullPage: true });
  await openTab(page, /^Tests/);
  await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
  await page.screenshot({ path: `${dir}/3-test-detail.png`, fullPage: true });
  await openTab(page, /^Bugs/);
  await page.waitForTimeout(800); // let the vote marks finish their entrance
  await page.screenshot({ path: `${dir}/4-bugs.png`, fullPage: true });
});
