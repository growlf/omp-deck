import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Layer B global setup.
 *
 * Runs once before any spec. Two jobs:
 *  1. Seed the onboarding flag so the SPA gate never bounces to the
 *     onboarding wizard (the wizard flow is out of scope for E2E).
 *  2. Log in once through the real login form and save the storageState,
 *     so every spec that needs an authenticated session inherits one cookie
 *     instead of re-submitting the form each time.
 *
 * The flag file lives in TMP_DIR which is owned by this suite only
 * (e2e/.tmp/) — same dir the booted server uses as DATA_DIR.
 */

const PORT = 18788;
const TMP_DIR = path.resolve(__dirname, ".tmp");
const STORAGE_STATE = path.join(TMP_DIR, "storageState.json");

export default async function globalSetup() {
  fs.mkdirSync(TMP_DIR, { recursive: true });

  // 1. Onboarding flag — the gate reads this per navigation.
  fs.writeFileSync(
    path.join(TMP_DIR, "onboarding.json"),
    JSON.stringify({
      version: 1,
      completedAt: new Date().toISOString(),
    }),
    "utf8",
  );

  // 2. One login through the real form, then persist the session.
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/login`, { waitUntil: "domcontentloaded" });
    await page.fill("input#password", "e2e-test-password");
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/$/, { timeout: 15_000 });
    await context.storageState({ path: STORAGE_STATE });
  } finally {
    await browser.close();
  }
}
