import { expect, test } from "@playwright/test";
import { AUTH_PASSWORD, STORAGE_STATE } from "./config.mjs";

/**
 * F3: /tasks renders — authed, header "N tasks · M columns"; create one task
 * (UI path via the create control, or the API as the fixture-independent
 * check); title appears on screen.
 */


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
        form: { password: AUTH_PASSWORD },
        maxRedirects: 0,
      });
      const setCookie = login.headers()["set-cookie"];
      expect(setCookie).toBeTruthy();
      return setCookie!.split(";")[0];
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
