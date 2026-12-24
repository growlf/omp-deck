import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./config.mjs";

/**
 * F4: /inbox create — authed, sidebar create → set title → click Capture →
 * the new item appears (title in the list, item reader shows it).
 *
 * Uses the app's own UI path (not the API) so the storageState-authenticated
 * browser exercises the same create flow a user would.
 */

test.describe("F4", () => {
  test.use({ storageState: STORAGE_STATE });

  test("sidebar create makes the item appear", async ({ page }) => {
  const title = `e2e inbox task ${Date.now()}`;

  await page.goto("/inbox", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/inbox/);
  await expect(page.locator("body")).toBeVisible();

  // Sidebar "Capture" button opens the compose pane.
  await page.getByRole("button", { name: "Capture" }).first().click();

  // The compose pane shows the title input (placeholder is distinctive).
  const titleInput = page.getByPlaceholder("Title — short summary of the thought");
  await expect(titleInput).toBeVisible({ timeout: 10_000 });
  await titleInput.fill(title);

  // The header "Capture" button creates the item; the reader shows it inline.
  await page.getByRole("button", { name: "Capture" }).last().click();

  // The list shows the new item title (the reader pane shows it too).
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 15_000 });

  // The reader pane opened for the new item — the promote action is visible.
  await expect(page.getByRole("button", { name: "Promote to task" }).first()).toBeVisible({ timeout: 15_000 });
  });
});
