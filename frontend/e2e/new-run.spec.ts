import { expect, test } from "@playwright/test";
import { waitForReady } from "./helpers";

test.describe("New run", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await waitForReady(page);
  });

  test("shows the editor with code and the free-tier privacy note", async ({ page }) => {
    await expect(page.getByTestId("editor")).toContainText("applyDiscount");
    await expect(page.getByRole("note")).toContainText("Don't paste private or company code");
  });

  test("Start run opens the live view", async ({ page }) => {
    await page.getByRole("button", { name: "Start run" }).click();
    await expect(page).toHaveURL(/\/runs\/sample$/);
    await expect(page.getByTestId("run-heading")).toBeVisible();
  });

  test("the Git repository tab checks the URL before Start run is allowed", async ({ page }) => {
    await page.getByRole("tab", { name: "Git repository" }).click();
    const start = page.getByRole("button", { name: "Start run" });
    await expect(start).toBeDisabled();

    await page.getByLabel("Repository URL").fill("not a url");
    await expect(page.getByText("Enter a repository URL that starts with https:// or git@.")).toBeVisible();
    await expect(start).toBeDisabled();

    await page.getByLabel("Repository URL").fill("https://github.com/BugsJS/express");
    await expect(page.getByText("Enter the path of the file to test.")).toBeVisible();
    await page.getByLabel("File to test").fill("lib/router/index.js");
    await expect(start).toBeEnabled();
  });

  test("Start run is refused with no test type chosen", async ({ page }) => {
    await page.getByLabel("Unit tests").uncheck();
    await page.getByLabel("API tests").uncheck();
    await expect(page.getByRole("button", { name: "Start run" })).toBeDisabled();
    await expect(page.getByText("Choose at least one test type.")).toBeVisible();
  });

  test("tabs switch with the arrow keys", async ({ page }) => {
    await page.getByRole("tab", { name: "Paste code" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Git repository" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Git repository" })).toBeFocused();
  });
});
