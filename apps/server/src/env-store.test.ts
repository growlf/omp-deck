import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	MANAGED_ENV_KEYS_LOADED,
	getDataDir,
	loadManagedEnvIntoProcess,
	applyManagedEnvUpdatesToProcess,
} from "./env-store.ts";

// Blank shell values must count as unset — the managed .env (Settings → Env)
// fills keys the launching shell never supplied a real value for. These tests
// pin the load/apply semantics against real temp files.

const KEY = "OMP_DECK_TEST_PROBE";

describe("env-store blank-value semantics", () => {
	let tmpDir: string;
	let savedEnv: NodeJS.ProcessEnv;
	let tmpEnvPath: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "env-store-"));
		tmpEnvPath = path.join(tmpDir, ".env");
		savedEnv = { ...process.env };
		MANAGED_ENV_KEYS_LOADED.clear();
		process.env.OMP_DECK_DATA_DIR = tmpDir;
	});

	afterEach(() => {
		process.env = savedEnv;
		MANAGED_ENV_KEYS_LOADED.clear();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	function writeManagedEnv(entries: Array<[string, string]>) {
		const body = entries.map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
		fs.writeFileSync(tmpEnvPath, body, "utf8");
	}

	test("blank OMP_DECK_DATA_DIR falls back to ~/.omp-deck", () => {
		process.env.OMP_DECK_DATA_DIR = "   ";
		expect(getDataDir()).toBe(path.join(os.homedir(), ".omp-deck"));
	});

	test("explicit OMP_DECK_DATA_DIR is resolved", () => {
		const override = path.join(os.tmpdir(), "my-data");
		process.env.OMP_DECK_DATA_DIR = `  ${override}  `;
		expect(getDataDir()).toBe(path.resolve(override));
	});

	test("load fills keys the shell left blank, marking them managed-owned", () => {
		writeManagedEnv([[KEY, "loaded-value"]]);
		process.env[KEY] = "   "; // shell exported an empty string
		loadManagedEnvIntoProcess();
		expect(process.env[KEY]).toBe("loaded-value");
		expect(MANAGED_ENV_KEYS_LOADED.has(KEY)).toBe(true);
	});

	test("load fills unset keys and marks them managed-owned", () => {
		writeManagedEnv([[KEY, "loaded-value"]]);
		delete process.env[KEY];
		loadManagedEnvIntoProcess();
		expect(process.env[KEY]).toBe("loaded-value");
		expect(MANAGED_ENV_KEYS_LOADED.has(KEY)).toBe(true);
	});

	test("load never overwrites a real shell-supplied value", () => {
		writeManagedEnv([[KEY, "managed-value"]]);
		process.env[KEY] = "shell-value";
		loadManagedEnvIntoProcess();
		expect(process.env[KEY]).toBe("shell-value");
		expect(MANAGED_ENV_KEYS_LOADED.has(KEY)).toBe(false);
	});

	test("apply refuses to clobber a shell-supplied value", () => {
		writeManagedEnv([[KEY, "managed-value"]]);
		process.env[KEY] = "shell-value";
		loadManagedEnvIntoProcess(); // fills nothing (shell value present)
		const propagated = applyManagedEnvUpdatesToProcess({ [KEY]: "new-value" });
		expect(propagated).toEqual([]);
		expect(process.env[KEY]).toBe("shell-value");
	});

	test("apply propagates a blank-shell-owned key and marks it managed", () => {
		writeManagedEnv([[KEY, "loaded-value"]]);
		process.env[KEY] = ""; // shell left it blank
		loadManagedEnvIntoProcess();
		const propagated = applyManagedEnvUpdatesToProcess({ [KEY]: "updated" });
		expect(propagated).toEqual([KEY]);
		expect(process.env[KEY]).toBe("updated");
		expect(MANAGED_ENV_KEYS_LOADED.has(KEY)).toBe(true);
	});

	test("apply deletes a key whose new value is null", () => {
		writeManagedEnv([[KEY, "loaded-value"]]);
		delete process.env[KEY];
		loadManagedEnvIntoProcess();
		const propagated = applyManagedEnvUpdatesToProcess({ [KEY]: null });
		expect(propagated).toEqual([KEY]);
		expect(process.env[KEY]).toBeUndefined();
		expect(MANAGED_ENV_KEYS_LOADED.has(KEY)).toBe(false);
	});
});
