import { expect, test } from "@playwright/test";

import { STORAGE_STATE } from "./config.mjs";

/**
 * F10: extension slash-command picker — an in-process session created through
 * the real browser path (the sidebar "New session" button) renders the
 * extension-registered /kb-search command in the composer picker, badged
 * "extension".
 *
 * Uses the browser store path (api.createSession → ws subscribe → select a
 * session) rather than a request-side fixture — the browser-side flow is
 * the thing under test. The server installs the plannotator-kb starter
 * extension (already present on this machine), so the live session registers
 * /kb-review, /kb-search and /kb-list.
 */
test.describe("F10", () => {
	test.use({ storageState: STORAGE_STATE });

	test("extension-registered commands appear in the composer picker", async ({ page }) => {
		await page.goto("/", { waitUntil: "domcontentloaded" });

		// Real browser store path — creates the session, subscribes over WS,
		// selects it as active.
		await page.getByRole("button", { name: "New session" }).first().click();

		const composer = page.getByPlaceholder("Message omp…");
		await expect(composer).toBeEnabled({ timeout: 30_000 });

		// Picker activates when the draft starts with "/".
		await composer.fill("/");

		const picker = page.getByRole("listbox", { name: "Slash commands" });
		await expect(picker).toBeVisible({ timeout: 15_000 });

		const row = picker.getByRole("option", { name: /\/kb-search/ }).first();
		await expect(row).toBeVisible({ timeout: 15_000 });
		// The row must carry the extension badge, not a deck/builtin/user one.
		await expect(row.getByText("extension")).toBeVisible();
	});
});
