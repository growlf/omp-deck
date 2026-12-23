import { expect, test } from "@playwright/test";
import { AUTH_PASSWORD, STORAGE_STATE } from "./config.mjs";

/**
 * F7: /routines renders the board — authed, header "Routines" + count line +
 * "New routine" button; create a routine via the API (the create UI path is
 * covered by the smoke unit test); the board shows the new routine.
 */

test.describe("F7-F8", () => {
  test.use({ storageState: STORAGE_STATE });

  test("/routines renders the board header", async ({ page }) => {
    await page.goto("/routines", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/routines/);
    // Header meta + count line + New routine button.
    await expect(page.getByText("Routines").first()).toBeVisible();
    await expect(
      page.locator("body").getByText(/\d+ total · \d+ enabled · \d+ pipelines/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /New routine/ }).first()).toBeVisible();
  });

  test("creating a routine makes its name visible on the board", async ({ page, request }) => {
    const sessionCookie = await (async () => {
      const login = await request.post("/login", {
        form: { password: AUTH_PASSWORD },
        maxRedirects: 0,
      });
      const setCookie = login.headers()["set-cookie"];
      expect(setCookie).toBeTruthy();
      return setCookie!.split(";")[0];
    })();

    const name = `e2e routine ${Date.now()}`;
    const created = await request.post("/api/routines", {
      headers: { cookie: sessionCookie },
      data: { name, cron: "0 9 * * *", actionKind: "bash", actionBody: "echo e2e" },
    });
    expect(created.status()).toBe(201);

    await page.goto("/routines", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });
  });

  /**
   * F8: run detail — trigger a routine's manual run via the API, then open the
   * per-run detail page and assert the run id + back-to-board link render.
   *
   * The V0 routine (`bash echo`) completes in well under a second, so the poll
   * for the run record resolves immediately; the detail page then reads the same
   * hermetic server.
   */
  test("run detail renders a triggered run", async ({ page, request }) => {
    const sessionCookie = await (async () => {
      const login = await request.post("/login", {
        form: { password: AUTH_PASSWORD },
        maxRedirects: 0,
      });
      const setCookie = login.headers()["set-cookie"];
      expect(setCookie).toBeTruthy();
      return setCookie!.split(";")[0];
    })();

    const name = `e2e run detail ${Date.now()}`;
    const created = await request.post("/api/routines", {
      headers: { cookie: sessionCookie },
      data: { name, cron: "0 9 * * *", actionKind: "bash", actionBody: "echo e2e-run-detail" },
    });
    expect(created.status()).toBe(201);
    const routine = (await created.json()) as { id: string };

    const trig = await request.post(`/api/routines/${routine.id}/run`, {
      headers: { cookie: sessionCookie },
    });
    expect(trig.status()).toBe(202);


    let runId: string | null = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const res = await request.get(`/api/routines/${routine.id}/runs?limit=5`, {
        headers: { cookie: sessionCookie },
      });
      const body = (await res.json()) as { runs: Array<{ id: string; trigger: string }> };
      const found = body.runs.find((r) => r.trigger === "manual") ?? body.runs[0];
      if (found) {
        runId = found.id;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(runId).toBeTruthy();

    await page.goto(`/routines/${routine.id}/runs/${runId}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(runId!, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: /Back to routines/ })).toBeVisible();
  });
});

