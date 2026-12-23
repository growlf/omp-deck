import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./config.mjs";

/**
 * F9: /settings beyond workspaces — the appearance section renders its theme
 * picker (heading + "System preference" meta + "Match system" button).
 * Hermetic: the deck's hermetic empty state means no settings exist yet, so
 * this asserts the section chrome, not data.
 */
test.describe("F9", () => {
  test.use({ storageState: STORAGE_STATE });

  test("/settings?section=appearance renders the theme picker", async ({ page }) => {
    await page.goto("/settings?section=appearance", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/settings/);
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect(page.getByText("System preference").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Match system" })).toBeVisible();
  });
});
