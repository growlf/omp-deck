import { expect, test } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

import { AUTH_PASSWORD, SESSIONS_DIR, STORAGE_STATE, TMP_DIR } from "./config.mjs";

// The deck's sessions root is the hermetic SESSIONS_DIR (see config.mjs).
// The SDK scans per-bucket subdirectories — a flat file at the root is
// invisible to the unscoped list path the browser's bootstrap uses, so the
// fixture lives under a bucket subdirectory.
const FILE = path.join(SESSIONS_DIR, "e2e-watch-1", "e2e-watch-session.jsonl");

/**
 * F5: external-session watch path — a session resumed with the external flag
 * renders the read-only WatchBanner instead of the live take-over affordance.
 *
 * Fixture: a JSONL session file the deck can tail read-only (the header line
 * must be `{ "type": "session", ... }` for readJsonlHeader to pick it up).
 */
test.describe("F5", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a tailer-backed session renders the watch banner", async ({ page, request }) => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(
      FILE,
      JSON.stringify({
        type: "session",
        id: "e2e-watch-1",
        title: "e2e watch session",
        cwd: TMP_DIR,
        timestamp: new Date().toISOString(),
      }) + "\n",
      "utf8",
    );

    const login = await request.post("/login", {
      form: { password: AUTH_PASSWORD },
      maxRedirects: 0,
    });
    expect(login.status()).toBe(303);
    const setCookie = login.headers()["set-cookie"];
    expect(setCookie).toBeTruthy();
    const cookie = setCookie!.split(";")[0];

    const created = await request.post("/api/sessions", {
      headers: { cookie },
      data: { cwd: TMP_DIR, resumeFromPath: FILE, external: true },
    });
    expect(created.status()).toBe(200);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    // Select the external session from the sidebar.
    await page.getByText("e2e watch session").first().click();
    // The WatchBanner renders for the external session.
    const banner = page.locator('[role="status"]').filter({ hasText: "Watching live session" });
    await expect(banner).toBeVisible({ timeout: 15_000 });
    // Fixture holds no live external process → lease probe returns free →
    // the banner shows the "file is free" subtitle and the Take over button is
    // ENABLED (disabled only when live or busy).
    await expect(banner).toContainText("The file is free — take over to own the session deck-side.");
    await expect(banner.getByRole("button", { name: "Take over" })).toBeEnabled();
  });
});
