import { expect, test } from "@playwright/test";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * F1: Unauth `/` → 303 → `/login` → form submit → 303 → `/` renders; wrong
 * password → 401 re-render with "Incorrect password."
 * F2: Gated API — no cookie → 401 JSON; with cookie → 200 `{tasks, states}`.
 *
 * F1 is browser-level (the real form). F2 is a pure request fixture — no
 * browser involved.
 */

const STORAGE_STATE = path.resolve(__dirname, ".tmp/storageState.json");

test("F1: unauthenticated / → login → submit → / renders", async ({ page }) => {
  // Unauthenticated visit to `/` — the server gate 303s to /login.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login/, { timeout: 15_000 });
  await expect(page).toHaveURL(/\/login/);

  // The login form is server-rendered.
  await expect(page.locator("input#password")).toBeVisible();
  await expect(page.locator('button[type="submit"]')).toBeVisible();

  // Submit the correct password — the server 303s to `/`.
  await page.fill("input#password", "e2e-test-password");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$/, { timeout: 15_000 });
  await expect(page).toHaveURL(/\/$/);
});

test("F1: wrong password → 401 re-render with 'Incorrect password.'", async ({ page }) => {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.fill("input#password", "not-the-password");
  await page.click('button[type="submit"]');
  // The form is re-rendered with the error in the .error alert box.
  await expect(page.locator(".error")).toContainText("Incorrect password.", {
    timeout: 10_000,
  });
});

test("F2: gated API — no cookie → 401 JSON; with cookie → 200", async ({ request }) => {
  const anon = await request.get("/api/tasks");
  expect(anon.status()).toBe(401);
  const anonBody = await anon.json();
  expect(anonBody).toMatchObject({ error: expect.any(String) });

  // Authenticated: submit the real form, read the session cookie off the 303.
  const login = await request.post("/login", {
    form: { password: "e2e-test-password" },
    maxRedirects: 0,
  });
  expect(login.status()).toBe(303);
  const setCookie = login.headers()["set-cookie"];
  expect(setCookie).toBeTruthy();
  const sessionCookie = setCookie!.split(";")[0];
  expect(sessionCookie).toContain("omp-deck-session=");

  const ok = await request.get("/api/tasks", { headers: { cookie: sessionCookie } });
  expect(ok.status()).toBe(200);
  const body = await ok.json();
  expect(body).toHaveProperty("tasks");
  expect(body).toHaveProperty("states");
  expect(Array.isArray(body.states)).toBe(true);
});

test.describe("F1 storageState", () => {
  test.use({ storageState: STORAGE_STATE });

  test("authenticated / renders the app shell", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    // The SPA settles on `/` (gate passes, root is served).
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("body")).toBeVisible();
  });
});
