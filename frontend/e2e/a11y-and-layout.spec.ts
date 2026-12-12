import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { startRun, waitForStop } from "./helpers";

async function expectNoSeriousAxeIssues(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  const serious = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.help} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")} on ${page.url()}`)).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("Accessibility and layout", () => {
  test("all three screens pass the axe scan and have no sideways scroll", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("editor")).toContainText("applyDiscount");
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);

    await page.getByRole("button", { name: "Start run" }).click();
    await waitForStop(page);
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);

    await page.getByRole("link", { name: "View verdicts (3)" }).click();
    await expect(page.getByTestId("verdict-t3")).toBeVisible();
    await expectNoSeriousAxeIssues(page);
    await expectNoSidewaysScroll(page);
  });

  test("a whole run can be started with the keyboard alone", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("editor")).toContainText("applyDiscount");
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => document.activeElement?.textContent ?? "");
      if (name === "Start run") break;
    }
    await expect(page.getByRole("button", { name: "Start run" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/runs\/sample$/);
    await waitForStop(page);
  });
});

async function expectNoSideways(page: Page) {
  await expectNoSidewaysScroll(page);
}

test("screenshots of each screen for design review", async ({ page }, info) => {
  const dir = `test-results/screens/${info.project.name}`;
  await page.goto("/");
  await expect(page.getByTestId("editor")).toContainText("applyDiscount");
  await page.screenshot({ path: `${dir}/1-new-run.png`, fullPage: true });
  await startRun(page);
  await waitForStop(page);
  await page.screenshot({ path: `${dir}/2-live-run.png`, fullPage: true });
  await page.getByRole("link", { name: "View verdicts (3)" }).click();
  await expect(page.getByTestId("verdict-t3")).toBeVisible();
  await page.waitForTimeout(800); // let the vote marks finish their entrance
  await page.screenshot({ path: `${dir}/3-verdicts.png`, fullPage: true });
});

test("on desktop the live view puts the steps beside the chart", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "two columns only on wide screens");
  await startRun(page);
  await waitForStop(page);
  const steps = await page.getByRole("heading", { name: "Round 3", exact: true }).boundingBox();
  const chart = await page.getByRole("figure").boundingBox();
  expect(steps && chart).toBeTruthy();
  expect(chart!.x).toBeGreaterThan(steps!.x + 200); // chart is in the right-hand column
  expect(Math.abs(chart!.y - steps!.y)).toBeLessThan(120); // and level with the steps, not below them
});
