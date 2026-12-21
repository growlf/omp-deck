/**
 * Tier-1 route tests for routes-settings.ts — env settings + server restart.
 *
 * Uses a tmpdir as OMP_DECK_DATA_DIR (same pattern as env-store.test.ts) and
 * an injectable restart spy. All routes are exercised through the real Hono
 * app via app.request(url, ...).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { PatchEnvSettingsResponse, RestartServerResponse } from "@omp-deck/protocol";

import type { AgentBridge } from "./bridge/types.ts";
import type { Config } from "./config.ts";
import { MANAGED_ENV_KEYS_LOADED } from "./env-store.ts";
import { buildSettingsRouter } from "./routes-settings.ts";

let tmpDir: string;
let savedEnv: NodeJS.ProcessEnv;

function makeConfig(): Config {
	return {
		host: "127.0.0.1",
		port: 0,
		webPort: 5173,
		defaultCwd: "/tmp",
		extraWorkspaces: [],
		devMode: false,
		idleTimeoutMs: 0,
		dbPath: "/tmp/deck.db",
		uploadsRoot: "/tmp/uploads",
		draftsRoot: "/tmp/drafts",
		autoStartCommand: null,
	} as Config;
}

interface BridgeSpy {
	bridge: AgentBridge;
	calls: Array<Record<string, unknown>>;
}

function makeBridgeSpy(): BridgeSpy {
	const calls: Array<Record<string, unknown>> = [];
	const bridge = {
		applyEnvUpdate: (update: Record<string, unknown>) => {
			calls.push(update);
		},
	} as unknown as AgentBridge;
	return { bridge, calls };
}

interface BuiltApp {
	app: Hono;
	bridgeSpy: BridgeSpy;
	config: Config;
}

function buildApp(restartServer?: () => RestartServerResponse): BuiltApp {
	const bridgeSpy = makeBridgeSpy();
	const config = makeConfig();
	const app = new Hono();
	app.route("/", buildSettingsRouter(bridgeSpy.bridge, config, { restartServer }));
	return { app, bridgeSpy, config };
}

beforeEach(() => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-settings-routes-"));
	savedEnv = { ...process.env };
	MANAGED_ENV_KEYS_LOADED.clear();
	process.env.OMP_DECK_DATA_DIR = tmpDir;
});

afterEach(() => {
	process.env = savedEnv;
	MANAGED_ENV_KEYS_LOADED.clear();
	try {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	} catch {}
});

describe("GET /settings/env", () => {
	test("returns entries + env file/data dir paths, restartRequired false on fresh install", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			entries: Array<{ key: string }>;
			envFilePath: string;
			dataDir: string;
			restartRequired: boolean;
		};
		expect(body.entries.length).toBeGreaterThan(0);
		expect(body.envFilePath).toBe(path.join(tmpDir, ".env"));
		expect(body.dataDir).toBe(tmpDir);
		expect(body.restartRequired).toBe(false);
		const keys = body.entries.map((e) => e.key);
		expect(keys).toContain("OMP_DECK_DEFAULT_CWD");
	});
});

describe("GET /settings/env/:key", () => {
	test("missing reveal=1 → 400", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env/OMP_DECK_DEFAULT_CWD");
		expect(res.status).toBe(400);
	});

	test("loopback + reveal=1 → 200 with source unset for an unconfigured key", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env/OMP_DECK_DEFAULT_CWD?reveal=1");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { key: string; value: string; isSet: boolean; source: string };
		expect(body.key).toBe("OMP_DECK_DEFAULT_CWD");
		expect(body.isSet).toBe(false);
		expect(body.source).toBe("unset");
		expect(body.value).toBe("");
	});

	test("non-loopback + reveal=1 → 403", async () => {
		const { app } = buildApp();
		const res = await app.request("http://evil.example.com/settings/env/OMP_DECK_DEFAULT_CWD?reveal=1");
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("secret reveal requires loopback");
	});

	test("unknown key → 404", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env/NOT_A_KEY?reveal=1");
		expect(res.status).toBe(404);
	});
});

describe("PATCH /settings/env", () => {
	test("happy: sets a path key, hot-applies, writes the managed .env", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ updates: { OMP_DECK_DEFAULT_CWD: "/tmp/workdir" } }),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as PatchEnvSettingsResponse;
		expect(body.appliedHot).toContain("OMP_DECK_DEFAULT_CWD");
		expect(process.env.OMP_DECK_DEFAULT_CWD).toBe("/tmp/workdir");

		const file = fs.readFileSync(path.join(tmpDir, ".env"), "utf8");
		expect(file).toContain("OMP_DECK_DEFAULT_CWD=/tmp/workdir");
	});

	test("invalid JSON body → 400", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: "not-json",
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("invalid json body");
	});

	test("unknown key → 400 with key named in the error", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ updates: { NOT_A_KEY: "x" } }),
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("NOT_A_KEY");
	});

	test("invalid value for an int key → 400 naming the key", async () => {
		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ updates: { OMP_DECK_IDLE_TIMEOUT_MS: "abc" } }),
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("OMP_DECK_IDLE_TIMEOUT_MS");
	});

	test("null value clears the key after it was set via the managed path", async () => {
		const { app } = buildApp();
		// Round-trip: seed the key through the PATCH route (writes .env + process.env),
		// then clear it with a null update.
		const seed = await app.request("http://localhost/settings/env", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ updates: { OMP_DECK_DEFAULT_CWD: "/tmp/workdir" } }),
		});
		expect(seed.status).toBe(200);
		expect(process.env.OMP_DECK_DEFAULT_CWD).toBe("/tmp/workdir");
		const res = await app.request("http://localhost/settings/env", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ updates: { OMP_DECK_DEFAULT_CWD: null } }),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as PatchEnvSettingsResponse;
		expect(body.appliedHot).toContain("OMP_DECK_DEFAULT_CWD");
		expect(process.env.OMP_DECK_DEFAULT_CWD).toBeUndefined();
	});
});

describe("POST /server/restart", () => {
	test("happy: loopback + injected restartServer → 200, spy called once", async () => {
		let restartCalls = 0;
		const restartSpy = (): RestartServerResponse => {
			restartCalls++;
			return { ok: true, pid: 1234, message: "restarting" };
		};
		const { app } = buildApp(restartSpy);
		const res = await app.request("http://localhost/server/restart", { method: "POST" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as RestartServerResponse;
		expect(body).toEqual({ ok: true, pid: 1234, message: "restarting" });
		expect(restartCalls).toBe(1);
	});

	test("non-loopback → 403 + restart spy NOT called", async () => {
		let restartCalls = 0;
		const restartSpy = (): RestartServerResponse => {
			restartCalls++;
			return { ok: true, message: "restarting" };
		};
		const { app } = buildApp(restartSpy);
		const res = await app.request("http://evil.example.com/server/restart", { method: "POST" });
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("restart requires loopback");
		expect(restartCalls).toBe(0);
	});

	test("no restartServer injected → 200 with ok:false", async () => {
		const { app } = buildApp(); // opts.restartServer undefined
		const res = await app.request("http://localhost/server/restart", { method: "POST" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as RestartServerResponse;
		expect(body).toEqual({ ok: false, message: "Restart is unavailable" });
	});
});

describe("launcher-derived env (workspace-delete fix)", () => {
	test("OMP_DECK_DEFAULT_CWD and OMP_DECK_WORKSPACES resolve as env-file/default — never process-env", async () => {
		// Simulate the fixed launcher (bin/omp-deck.mjs): it exports DATA_DIR,
		// DB_PATH, UPLOADS_ROOT, WEB_DIST, STARTER_SKILLS_DIR and
		// STARTER_EXTENSIONS_DIR — deliberately NOT OMP_DECK_DEFAULT_CWD. The
		// server (config.ts:92) defaults it to the owner's home itself.
		// The workspace page derives readOnly from these entry sources
		// (useWorkspaces: source.workspaces/defaultCwd === "process-env"), so a
		// stale workspace must be deletable when the launcher-derived env is used.
		const launcherEnv: Record<string, string> = {
			OMP_DECK_DATA_DIR: tmpDir,
			OMP_DECK_DB_PATH: path.join(tmpDir, "deck.db"),
			OMP_DECK_UPLOADS_ROOT: path.join(tmpDir, "uploads"),
			OMP_DECK_WEB_DIST: path.join(os.tmpdir(), "dist"),
			OMP_DECK_STARTER_SKILLS_DIR: path.join(os.tmpdir(), "skills"),
			OMP_DECK_STARTER_EXTENSIONS_DIR: path.join(os.tmpdir(), "ext"),
			// Deliberately NO OMP_DECK_DEFAULT_CWD
		};
		process.env = { ...savedEnv, ...launcherEnv } as NodeJS.ProcessEnv;
		delete process.env.OMP_DECK_DEFAULT_CWD;
		// Managed .env with WORKSPACES only — same shape as the live install.
		fs.writeFileSync(
			path.join(tmpDir, ".env"),
			`OMP_DECK_WORKSPACES=${tmpDir}/stale-ws-1,${tmpDir}/stale-ws-2\n`,
		);

		const { app } = buildApp();
		const res = await app.request("http://localhost/settings/env");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			entries: Array<{ key: string; source: string }>;
		};
		const cwd = body.entries.find((e) => e.key === "OMP_DECK_DEFAULT_CWD");
		const workspaces = body.entries.find((e) => e.key === "OMP_DECK_WORKSPACES");
		expect(cwd).toBeDefined();
		expect(cwd!.source).not.toBe("process-env");
		expect(workspaces).toBeDefined();
		expect(workspaces!.source).not.toBe("process-env");
	});
});
