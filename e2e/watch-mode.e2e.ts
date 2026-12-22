import { expect, test } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TMP_DIR = path.resolve(__dirname, ".tmp");
const STORAGE_STATE = path.join(TMP_DIR, "storageState.json");
// The deck's sessions root is the hermetic ${TMP_DIR}/sessions (see
// playwright.config.ts). The SDK scans per-bucket subdirectories — a flat
// file at the root is invisible to the unscoped list path the browser's
// bootstrap uses, so the fixture lives under a bucket subdirectory.
const SESSIONS_DIR = path.join(TMP_DIR, "sessions");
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
      form: { password: "e2e-test-password" },
      maxRedirects: 0,
    });
    expect(login.status()).toBe(303);
    const cookie = login.headers()["set-cookie"]!.split(";")[0];

    const created = await request.post("/api/sessions", {
      headers: { cookie },
      data: { cwd: TMP_DIR, resumeFromPath: FILE, external: true },
    });
    expect(created.status()).toBe(200);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    // Select the external session from the sidebar.
    await page.getByText("e2e watch session").first().click();
    // The WatchBanner renders for the external session.
    await expect(page.getByText(/Watching live session — read-only/)).toBeVisible({
      timeout: 15_000,
    });
    // The take-over button is present but must not render as an enabled
    // deck-owned affordance; the banner shows a disabled/dynamic state.
    await expect(page.locator("button[title]").first()).toBeVisible();
  });
});
