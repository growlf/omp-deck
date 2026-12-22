import { describe, test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// The launcher's pure helpers live in launcher-lib.sh (sourced by
// Start-OMP-Deck.sh). These tests exercise the exact TLS/URL rules against
// fixture certs in a temp dir — the repo's own apps/web/ssl is never touched.

const ROOT = import.meta.dirname;
const LIB = path.join(ROOT, "launcher-lib.sh");

const isUnix = process.platform !== "win32";

function fixtureDir(pems) {
  const dir = mkdtempSync(path.join(tmpdir(), "launcher-lib-"));
  for (const pem of pems) {
    mkdirSync(path.join(dir, "apps", "web", "ssl"), { recursive: true });
    writeFileSync(path.join(dir, "apps", "web", "ssl", pem), "fixture\n");
  }
  return dir;
}

// Strip everything OMP_DECK_* from the inherited env: Bun auto-loads the
// repo .env (LAN bind + auth password), and the repo's conventions are not
// part of these assertions. Each test sets the vars it cares about.
const ENV_VARS_TO_STRIP = Object.keys(process.env).filter((k) => k.startsWith("OMP_DECK_"));

function run({ fn, cwd, home, env = {} }) {
  const envVars = { HOME: home, ...env };
  const base = { ...process.env };
  for (const k of ENV_VARS_TO_STRIP) delete base[k];
  const res = spawnSync(
    "bash",
    ["-c", `source "${LIB}" && ${fn}`],
    { cwd, encoding: "utf8", env: { ...base, ...envVars } },
  );
  if (res.status !== 0) throw new Error(`bash failed (${res.status}): ${res.stderr}`);
  return res.stdout.trim();
}

describe.skipIf(!isUnix)("launcher-lib.sh — direct_url", () => {
  test("both certs present, DEV unset → https", () => {
    const dir = fixtureDir(["server.pem", "server-key.pem"]);
    try {
      expect(run({ fn: "direct_url", cwd: dir, home: dir })).toBe("https://127.0.0.1:8788");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("server.pem alone (no key) → http — must NOT claim HTTPS", () => {
    const dir = fixtureDir(["server.pem"]);
    try {
      expect(run({ fn: "direct_url", cwd: dir, home: dir })).toBe("http://127.0.0.1:8788");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("both certs + OMP_DECK_DEV=1 → http (dev suppresses TLS)", () => {
    const dir = fixtureDir(["server.pem", "server-key.pem"]);
    try {
      expect(
        run({ fn: "direct_url", cwd: dir, home: dir, env: { OMP_DECK_DEV: "1" } }),
      ).toBe("http://127.0.0.1:8788");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("both certs + OMP_DECK_DEV=0 → https (only exactly \"1\" suppresses)", () => {
    const dir = fixtureDir(["server.pem", "server-key.pem"]);
    try {
      expect(
        run({ fn: "direct_url", cwd: dir, home: dir, env: { OMP_DECK_DEV: "0" } }),
      ).toBe("https://127.0.0.1:8788");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("no certs → http", () => {
    const dir = fixtureDir([]);
    try {
      expect(run({ fn: "direct_url", cwd: dir, home: dir })).toBe("http://127.0.0.1:8788");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("explicit OMP_DECK_HOST and OMP_DECK_PORT are honoured", () => {
    const dir = fixtureDir([]);
    try {
      expect(
        run({
          fn: "direct_url",
          cwd: dir,
          home: dir,
          env: { OMP_DECK_HOST: "192.168.42.104", OMP_DECK_PORT: "9999" },
        }),
      ).toBe("http://192.168.42.104:9999");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!isUnix)("launcher-lib.sh — direct_data_dir", () => {
  test("blank OMP_DECK_DATA_DIR → ~/.omp-deck", () => {
    const dir = fixtureDir([]);
    try {
      expect(
        run({ fn: "direct_data_dir", cwd: dir, home: dir, env: { OMP_DECK_DATA_DIR: "   " } }),
      ).toBe(path.join(dir, ".omp-deck"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("explicit value is trimmed and preserved", () => {
    const dir = fixtureDir([]);
    try {
      expect(
        run({
          fn: "direct_data_dir",
          cwd: dir,
          home: dir,
          env: { OMP_DECK_DATA_DIR: "  /tmp/my-data  " },
        }),
      ).toBe("/tmp/my-data");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
