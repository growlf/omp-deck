// Shared E2E constants — the suite is hermetic (throwaway DB, state dir,
// sessions root, web dist; prod `~/.omp-deck` and the shared dev dist are
// never touched). PORT is also baked at build time in
// apps/web/package.json's `build:e2e` script (JSON can't import this module) —
// keep the two in sync.
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PORT = 18788;
export const HOST = "127.0.0.1";
export const E2E_DIR = __dirname;
export const TMP_DIR = path.join(E2E_DIR, ".tmp");
export const DIST = path.join(TMP_DIR, "dist");
export const STORAGE_STATE = path.join(TMP_DIR, "storageState.json");
export const SESSIONS_DIR = path.join(TMP_DIR, "sessions");
export const AUTH_PASSWORD = "e2e-test-password";
