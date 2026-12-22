import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Layer B — browser-level E2E.
 *
 * Boots the real server on a dedicated port with its own throwaway DB,
 * state dir, sessions root, and web dist (all derived from this file's
 * location so the suite is hermetic and never touches the prod data dir
 * or the dev checkout's data).
 *
 * The gate is ON (OMP_DECK_AUTH_PASSWORD) — the whole point of the flows is
 * exercising the auth gate end-to-end.
 */

const PORT = 18788;
const HOST = "127.0.0.1";
const E2E_DIR = __dirname;
const TMP_DIR = path.join(E2E_DIR, ".tmp");
// Hermetic build — `bun run build:e2e` (apps/web build:e2e) builds into
// this dir with its own baked WS port + outDir, so the shared prod dist
// and the dev checkout's dist are never touched.
const DIST = path.join(TMP_DIR, "dist");

export default defineConfig({
  testDir: __dirname,
  testMatch: "**/*.e2e.ts",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://${HOST}:${PORT}`,
    trace: "on-first-retry",
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
  globalSetup: path.resolve(E2E_DIR, "global-setup.ts"),
  webServer: {
    command: "bun apps/server/src/index.ts",
    url: `http://${HOST}:${PORT}/api/health`,
    cwd: path.resolve(E2E_DIR, ".."),
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      OMP_DECK_DEV: "1",
      OMP_DECK_PORT: String(PORT),
      OMP_DECK_HOST: HOST,
      OMP_DECK_WEB_DIST: DIST,
      OMP_DECK_DB_PATH: path.join(TMP_DIR, "deck.db"),
      OMP_DECK_DATA_DIR: TMP_DIR,
      OMP_DECK_SESSIONS_DIR: path.join(TMP_DIR, "sessions"),
      OMP_DECK_DEFAULT_CWD: TMP_DIR,
      OMP_DECK_AUTH_PASSWORD: "e2e-test-password",
    },
  },
});
