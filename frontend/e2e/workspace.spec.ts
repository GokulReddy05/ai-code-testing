import { expect, test } from "@playwright/test";
import { startRun, waitForReady, waitForStop } from "./helpers";

test.describe("Workspace before a run", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await waitForReady(page);
  });

  test("shows the editor, the settings and the privacy note", async ({ page }) => {
    await expect(page.getByRole("note")).toContainText("Don't paste private or company code");
    await expect(page.getByRole("group", { name: "Test types" })).toBeVisible();
  });

  test("the Git repository tab checks the URL before Start run is allowed", async ({ page }) => {
    await page.getByRole("tab", { name: "Git repository" }).click();
    const start = page.getByRole("button", { name: "Start run" });
    await expect(start).toBeDisabled();
    await page.getByLabel("Repository URL").fill("not a url");
    await expect(page.getByText("Enter a repository URL that starts with https:// or git@.")).toBeVisible();
    await page.getByLabel("Repository URL").fill("https://github.com/BugsJS/express");
    await page.getByLabel("File to test").fill("lib/router/index.js");
    await expect(start).toBeEnabled();
  });

  test("Start run is refused with no test type chosen", async ({ page }) => {
    await page.getByLabel("Unit tests").uncheck();
    await page.getByLabel("API tests").uncheck();
    await expect(page.getByRole("button", { name: "Start run" })).toBeDisabled();
    await expect(page.getByText("Choose at least one test type.")).toBeVisible();
  });
});

test.describe("Workspace during and after a run", () => {
  test("starting a run stays on the same page with the code still visible", async ({ page }) => {
    await startRun(page);
    expect(new URL(page.url()).pathname).toBe("/");
    await expect(page.getByTestId("editor")).toContainText("applyDiscount");
    await expect(page.getByRole("button", { name: "Edit code" })).toBeVisible();
  });

  test("the editor gutter shows line coverage once the run has measured it", async ({ page }) => {
    // (The exact round-1 state, lines 23–24 never ran, is checked by the reducer unit test;
    // here we check the browser draws the markers, without racing a moment that lasts ~1.5 s.)
    await startRun(page);
    await waitForStop(page);
    const editor = page.getByTestId("editor");
    // CodeMirror only draws lines near the visible area; scroll to the end so every marker is drawn (matters on phones).
    await editor.locator(".cm-scroller").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    // (CodeMirror also renders one invisible marker to size the gutter; only visible ones count)
    await expect(editor.locator(".cm-tt-cov-covered").filter({ visible: true }).first()).toBeVisible();
    await expect(editor.locator(".cm-tt-cov-missed").filter({ visible: true })).toHaveCount(0);
    await expect(page.getByTestId("editor-legend")).toBeVisible();
  });

  test("progress ends with the stop reason, final coverage and cost", async ({ page }) => {
    await startRun(page);
    await waitForStop(page);
    await expect(page.getByTestId("coverage-line")).toContainText("100%");
    await expect(page.getByTestId("coverage-branch")).toContainText("100%");
    await expect(page.getByTestId("budget")).toContainText("13 AI calls");
  });

  test("Edit code leaves the run and makes the editor editable again", async ({ page }) => {
    await startRun(page);
    await page.getByRole("button", { name: "Edit code" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("button", { name: "Start run" })).toBeVisible();
  });
});
