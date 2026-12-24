import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { AUTH_PASSWORD, STORAGE_STATE } from "./config.mjs";

/**
 * F6: workspace-remove flow — pinned row → Remove → confirm modal → row gone.
 *
 * Regression: the remove flow used to swallow the unpin failure and leave a
 * Cancel-only modal (the error banner rendered behind the z-50 overlay). The
 * modal now owns its error state and shows the server message inline.
 *
 * The fixture is a pinned workspace seeded through the real env-file API on
 * the hermetic server (throwaway TMP_DIR — never prod).
 */

const WORKSPACE = "/tmp/e2e-workspace-1";

async function sessionCookie(request: APIRequestContext): Promise<string> {
	const login = await request.post("/login", { form: { password: AUTH_PASSWORD }, maxRedirects: 0 });
	expect(login.status()).toBe(303);
	const setCookie = login.headers()["set-cookie"];
	expect(setCookie).toBeTruthy();
	return setCookie!.split(";")[0];
}

test.describe("F6", () => {
	test.use({ storageState: STORAGE_STATE });

	test("removing a pinned workspace closes the modal and drops the row", async ({ page, request }) => {
		const cookie = await sessionCookie(request);
		const seed = await request.patch("/api/settings/env", {
			headers: { cookie },
			data: { updates: { OMP_DECK_WORKSPACES: WORKSPACE } },
		});
		expect(seed.status()).toBe(200);

		await page.goto("/settings?section=workspaces", { waitUntil: "domcontentloaded" });
		await expect(page.getByText(WORKSPACE, { exact: true })).toBeVisible({ timeout: 15_000 });

		await page.getByTitle("Remove", { exact: true }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();

		// Confirm inside the modal — the row must disappear and the modal close.
		await dialog.getByRole("button", { name: "Remove" }).click();
		await expect(dialog).toBeHidden({ timeout: 15_000 });
		await expect(page.getByText(WORKSPACE, { exact: true })).toBeHidden({ timeout: 15_000 });

		// Prove the removal persisted server-side, not just in the DOM.
		const after = await request.get("/api/workspaces", { headers: { cookie } });
		expect(after.status()).toBe(200);
		const { workspaces } = await after.json<{ workspaces: Array<{ cwd: string }> }>();
		expect(workspaces.map((w) => w.cwd)).not.toContain(WORKSPACE);
	});

	test("a failed remove stays open with the server error inline", async ({ page, request }) => {
		const cookie = await sessionCookie(request);
		const seed = await request.patch("/api/settings/env", {
			headers: { cookie },
			data: { updates: { OMP_DECK_WORKSPACES: WORKSPACE } },
		});
		expect(seed.status()).toBe(200);

		await page.goto("/settings?section=workspaces", { waitUntil: "domcontentloaded" });
		await expect(page.getByText(WORKSPACE, { exact: true })).toBeVisible({ timeout: 15_000 });

		// Simulate the server rejecting the unpin (e.g. invalid env value).
		await page.route("**/api/settings/env", async (route) => {
			await route.fulfill({
				status: 400,
				contentType: "application/json",
				body: JSON.stringify({ error: "Workspace path is not allowed" }),
			});
		});

		await page.getByTitle("Remove", { exact: true }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Remove" }).click();

		// The error renders inline inside the dialog and the modal stays open.
		const alert = dialog.getByRole("alert");
		await expect(alert).toContainText("Workspace path is not allowed", { timeout: 15_000 });
		await expect(dialog).toBeVisible();
	});
});
