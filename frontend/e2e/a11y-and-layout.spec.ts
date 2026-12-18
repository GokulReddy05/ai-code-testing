import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openTab, waitForReady, waitForStop } from "./helpers";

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
  test("every page and tab passes the axe scan with no sideways scroll", async ({ page }) => {
    for (const path of ["/", "/runs"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectNoSeriousAxeIssues(page);
      await expectNoSidewaysScroll(page);
    }
    await page.goto("/new");
    await waitForReady(page);
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);

    await page.getByRole("button", { name: "Start test run" }).click();
    await waitForStop(page);
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);
    await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);
    for (const tab of [/^Possible bugs/, /^Your code/, /^How the run went/]) {
      await openTab(page, tab);
      await expectNoSeriousAxeIssues(page);
      await expectNoSidewaysScroll(page);
    }
  });

  test("a run can be started and its tabs switched with the keyboard alone", async ({ page }) => {
    await page.goto("/new");
    await waitForReady(page);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if ((await page.evaluate(() => document.activeElement?.textContent ?? "")) === "Start test run") break;
    }
    await expect(page.getByRole("button", { name: "Start test run" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/runs\/sample$/);
    await page.getByRole("tab", { name: /^Test results/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /^Possible bugs/ })).toHaveAttribute("aria-selected", "true");
  });

  test("on desktop the code and the settings sit side by side", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "two columns only on wide screens");
    await page.goto("/new");
    await waitForReady(page);
    const editor = await page.getByTestId("editor-pane").boundingBox();
    const panel = await page.getByTestId("side-panel").boundingBox();
    expect(panel!.x).toBeGreaterThan(editor!.x + editor!.width - 10);
    expect(Math.abs(panel!.y - editor!.y)).toBeLessThan(60);
  });
});

test("screenshots of each page for design review", async ({ page }, info) => {
  const dir = `test-results/screens/${info.project.name}`;
  await page.goto("/");
  await expect(page.getByTestId("runs-table")).toBeVisible();
  await page.screenshot({ path: `${dir}/1-home.png`, fullPage: true });
  await page.goto("/new");
  await waitForReady(page);
  await page.screenshot({ path: `${dir}/2-new-run.png`, fullPage: true });
  await page.getByRole("button", { name: "Start test run" }).click();
  await waitForStop(page);
  await page.screenshot({ path: `${dir}/3-results.png`, fullPage: true });
  await page.getByRole("button", { name: /rounds to 2 decimals/ }).click();
  await page.screenshot({ path: `${dir}/4-test-expanded.png`, fullPage: true });
  await openTab(page, /^Possible bugs/);
  await page.waitForTimeout(800); // let the vote marks finish their entrance
  await page.screenshot({ path: `${dir}/5-bug-checks.png`, fullPage: true });
});
