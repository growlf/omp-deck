import { expect, test } from "@playwright/test";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * F3: /tasks renders — authed, header "N tasks · M columns"; create one task
 * (UI path via the create control, or the API as the fixture-independent
 * check); title appears on screen.
 */

const STORAGE_STATE = path.resolve(__dirname, ".tmp/storageState.json");

test.describe("F3", () => {
  test.use({ storageState: STORAGE_STATE });

  test("/tasks renders the kanban board with the header", async ({ page }) => {
    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    // Lands on the board, not the login page or an empty shell.
    await expect(page).toHaveURL(/\/tasks/);
    await expect(
      page.locator("body").getByText(/^\d+ tasks? · \d+ columns?$/),
    ).toBeVisible();
  });

  test("creating a task makes its title visible in the board", async ({ page, request }) => {
    // Create via the API (the UI create path is covered by the smoke unit test)
    // — the point is that the board reflects the new task.
    const sessionCookie = await (async () => {
      const login = await request.post("/login", {
        form: { password: "e2e-test-password" },
        maxRedirects: 0,
      });
      return login.headers()["set-cookie"]!.split(";")[0];
    })();
    const state = (await (await request.get("/api/tasks", { headers: { cookie: sessionCookie } })).json()).states[0];
    expect(state).toBeTruthy();
    const title = `e2e task ${Date.now()}`;
    const created = await request.post("/api/tasks", {
      headers: { cookie: sessionCookie },
      data: { title, state: state.id },
    });
    expect(created.status()).toBe(201);

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
  });
});
