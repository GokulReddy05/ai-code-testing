import { expect, test } from "@playwright/test";
import { startRun, waitForReady } from "./helpers";

test.describe("Home and All runs: what the app is and where things are", () => {
  test("Home says what TestingTool does, how it works, and lists recent runs", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Test your code" })).toBeVisible();
    await expect(page.getByTestId("how-it-works").getByRole("listitem")).toHaveCount(3);
    await expect(page.getByTestId("runs-table")).toContainText("pricing.js");
    await expect(page.getByTestId("runs-table")).toContainText("1 bug found");
    const menu = page.getByRole("button", { name: "Menu" });
    if (await menu.isVisible()) await menu.click(); // on a phone the navigation sits behind Menu
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });

  test("the sidebar leads to New test run and All runs", async ({ page }) => {
    await page.goto("/");
    const menu = page.getByRole("button", { name: "Menu" });
    if (await menu.isVisible()) await menu.click(); // phone
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "All runs" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "All runs" })).toBeVisible();
    await page.getByTestId("runs-table").getByRole("link", { name: "pricing.js" }).click();
    await expect(page).toHaveURL(/\/runs\/sample$/);
  });
});

test.describe("New test run", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/new");
    await waitForReady(page);
  });

  test("shows the editor, the settings and the privacy note", async ({ page }) => {
    await expect(page.getByRole("note")).toContainText("Don't paste private or company code");
    await expect(page.getByRole("group", { name: "Test types" })).toBeVisible();
  });

  test("the GitHub tab checks the URL before Start test run is allowed", async ({ page }) => {
    await page.getByRole("tab", { name: "GitHub repository" }).click();
    const start = page.getByRole("button", { name: "Start test run" });
    await expect(start).toBeDisabled();
    await page.getByLabel("Repository URL").fill("not a url");
    await expect(page.getByText("Enter a repository URL that starts with https://.")).toBeVisible();
    await page.getByLabel("Repository URL").fill("https://github.com/BugsJS/express");
    await page.getByLabel("File to test").fill("lib/router/index.js");
    await expect(start).toBeEnabled();
  });

  test("Start test run is refused with no test type chosen", async ({ page }) => {
    await page.getByLabel(/Unit tests/).uncheck();
    await page.getByLabel(/API tests/).uncheck();
    await expect(page.getByRole("button", { name: "Start test run" })).toBeDisabled();
    await expect(page.getByText("Choose at least one test type.")).toBeVisible();
  });

  test("starting opens the run's results page", async ({ page }) => {
    await startRun(page);
    await expect(page.getByRole("tab", { name: /^Test results/ })).toHaveAttribute("aria-selected", "true");
  });
});
