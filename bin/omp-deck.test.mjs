import { describe, test, expect } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import { resolveDataDir, buildEnvForServer } from "./omp-deck.mjs";

// The shim must agree with env-store, the launcher and the server on the data
// dir: a blank OMP_DECK_DATA_DIR is not a valid override — it must fall back
// (regression: ??= only assigns null/undefined, so a blank string kept the
// fallback from resolving while the env var itself pointed nowhere, splitting
// the managed .env, deck.db and pidfile across two locations).

describe("resolveDataDir", () => {
	test("blank OMP_DECK_DATA_DIR falls back to ~/.omp-deck", () => {
		expect(resolveDataDir({ OMP_DECK_DATA_DIR: "   " })).toBe(
			path.join(os.homedir(), ".omp-deck"),
		);
	});

	test("unset OMP_DECK_DATA_DIR falls back to ~/.omp-deck", () => {
		expect(resolveDataDir({})).toBe(path.join(os.homedir(), ".omp-deck"));
	});

	test("explicit value is trimmed and resolved", () => {
		const override = path.join(os.tmpdir(), "my-data");
		expect(resolveDataDir({ OMP_DECK_DATA_DIR: `  ${override}  ` })).toBe(path.resolve(override));
		expect(resolveDataDir({ OMP_DECK_DATA_DIR: ".rel/dir" })).toBe(path.resolve(".rel/dir"));
	});
});

describe("buildEnvForServer", () => {
	const dataDir = path.join("/nowhere", "data");

	test("blank data dir falls back to the resolved default", () => {
		const env = buildEnvForServer({ OMP_DECK_DATA_DIR: "  " }, dataDir);
		expect(env.OMP_DECK_DATA_DIR).toBe(dataDir);
	});

	test("unset data dir falls back to the resolved default", () => {
		const env = buildEnvForServer({}, dataDir);
		expect(env.OMP_DECK_DATA_DIR).toBe(dataDir);
	});

	test("real overrides win", () => {
		const env = buildEnvForServer(
			{ OMP_DECK_DATA_DIR: "/elsewhere", OMP_DECK_DB_PATH: "/elsewhere/deck.db" },
			dataDir,
		);
		expect(env.OMP_DECK_DATA_DIR).toBe("/elsewhere");
		expect(env.OMP_DECK_DB_PATH).toBe("/elsewhere/deck.db");
	});

	test("blank deck.db path falls back to the data dir", () => {
		const env = buildEnvForServer({ OMP_DECK_DATA_DIR: dataDir, OMP_DECK_DB_PATH: "" }, dataDir);
		expect(env.OMP_DECK_DB_PATH).toBe(path.join(dataDir, "deck.db"));
	});

	test("unset deck.db path defaults to the data dir", () => {
		const env = buildEnvForServer({ OMP_DECK_DATA_DIR: dataDir }, dataDir);
		expect(env.OMP_DECK_DB_PATH).toBe(path.join(dataDir, "deck.db"));
	});

	test("blank uploads root falls back to the data dir", () => {
		const env = buildEnvForServer(
			{ OMP_DECK_DATA_DIR: dataDir, OMP_DECK_UPLOADS_ROOT: "  " },
			dataDir,
		);
		expect(env.OMP_DECK_UPLOADS_ROOT).toBe(path.join(dataDir, "uploads"));
	});

	test("real uploads root override wins", () => {
		const env = buildEnvForServer({ OMP_DECK_UPLOADS_ROOT: "/elsewhere/u" }, dataDir);
		expect(env.OMP_DECK_UPLOADS_ROOT).toBe("/elsewhere/u");
	});

	test("does NOT synthesize OMP_DECK_DEFAULT_CWD (server defaults it itself)", () => {
		const env = buildEnvForServer({}, dataDir);
		expect(env.OMP_DECK_DEFAULT_CWD).toBeUndefined();
	});

	test("real DEFAULT_CWD override wins when the launching shell sets it", () => {
		const env = buildEnvForServer({ OMP_DECK_DEFAULT_CWD: "/elsewhere/ws" }, dataDir);
		expect(env.OMP_DECK_DEFAULT_CWD).toBe("/elsewhere/ws");
	});

	test("does not mutate the input env", () => {
		const src = { OMP_DECK_DATA_DIR: "" };
		buildEnvForServer(src, dataDir);
		expect(src).toEqual({ OMP_DECK_DATA_DIR: "" });
	});
});
