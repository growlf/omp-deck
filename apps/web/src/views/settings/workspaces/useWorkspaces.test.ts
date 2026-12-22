/**
 * Tests for the env-write orchestration extracted into standalone functions
 * (pinWorkspace / unpinWorkspace / setDefaultWorkspace) from useWorkspaces.ts.
 *
 * The hook's useCallback wrappers are thin delegates over these functions and
 * keep the refreshAndStore call after each applied change; tests exercise the
 * decision logic directly with @/lib/settings-api and @/lib/api mocked per
 * test. @/lib/workspace-list pure helpers are covered via the same public
 * paths plus a direct round-trip check.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { EnvValueSource } from "@omp-deck/protocol";

import { addWorkspace, removeWorkspace } from "@/lib/workspace-list";

const WORKSPACES_KEY = "OMP_DECK_WORKSPACES";
const DEFAULT_CWD_KEY = "OMP_DECK_DEFAULT_CWD";

// ── Per-test mutable mock state ──────────────────────────────────────────────

interface FakeEntry {
	key: string;
	masked: string;
	isSet: boolean;
	source: EnvValueSource;
}

let listEnvEntries: FakeEntry[];
let patchCalls: Array<Record<string, string | null>>;
let listEnvError: Error | null;
let patchEnvError: Error | null;

/** Minimal EnvEntry-shaped fake: the orchestration only reads key/masked/isSet/source. */
function fakeEntry(
	key: string,
	opts: { masked?: string; isSet?: boolean; source?: EnvValueSource } = {},
): FakeEntry {
	return {
		key,
		masked: opts.masked ?? "",
		isSet: opts.isSet ?? true,
		source: opts.source ?? "env-file",
	};
}

mock.module("@/lib/settings-api", () => ({
	settingsApi: {
		listEnv: () => {
			if (listEnvError) return Promise.reject(listEnvError);
			return Promise.resolve({
				entries: listEnvEntries,
				envFilePath: "/etc/omp-deck/.env",
				dataDir: "/data",
				restartRequired: false,
			});
		},
		patchEnv: (updates: Record<string, string | null>) => {
			patchCalls.push(updates);
			if (patchEnvError) return Promise.reject(patchEnvError);
			return Promise.resolve({});
		},
	},
}));

// Mirror of the real ApiError shape. Exported so that transitive imports
// (the store, via useWorkspaces) never see `undefined` for it.
class ApiError extends Error {
	constructor(
		public status: number,
		public path: string,
		public payload: string,
	) {
		super(`HTTP ${status} ${path}: ${payload}`);
		this.name = "ApiError";
	}
	get code(): string | undefined {
		try {
			const parsed = JSON.parse(this.payload) as { code?: unknown };
			return typeof parsed.code === "string" ? parsed.code : undefined;
		} catch {
			return undefined;
		}
	}
}

mock.module("@/lib/api", () => ({
	api: {
		listWorkspaces: () => Promise.resolve({ workspaces: [], defaultCwd: "" }),
	},
	ApiError,
}));

// Import after the mocks are registered so the module under test picks them up.
const { pinWorkspace, unpinWorkspace, setDefaultWorkspace } = await import("./useWorkspaces");

beforeEach(() => {
	listEnvEntries = [];
	patchCalls = [];
	listEnvError = null;
	patchEnvError = null;
});

// ── pinWorkspace ─────────────────────────────────────────────────────────────

describe("pinWorkspace", () => {
	test("adds the path to an empty list and patches the env file", async () => {
		const applied = await pinWorkspace("/x");
		expect(applied).toBe(true);
		expect(patchCalls).toEqual([{ [WORKSPACES_KEY]: "/x" }]);
	});

	test("appends to an existing list without duplicating the path", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a" })];
		const applied = await pinWorkspace("/b");
		expect(applied).toBe(true);
		expect(patchCalls).toEqual([{ [WORKSPACES_KEY]: "/a,/b" }]);
	});

	test("is a no-op when the path is already pinned (no patch call)", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a" })];
		const applied = await pinWorkspace("/a/");
		expect(applied).toBe(false);
		expect(patchCalls).toEqual([]);
	});

	test("treats an entry with isSet=false as unset (rawValue gate)", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a", isSet: false })];
		const applied = await pinWorkspace("/x");
		expect(applied).toBe(true);
		expect(patchCalls).toEqual([{ [WORKSPACES_KEY]: "/x" }]);
	});
});

// ── unpinWorkspace ───────────────────────────────────────────────────────────

describe("unpinWorkspace", () => {
	test("removes one path from a non-empty list", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a,/b" })];
		const applied = await unpinWorkspace("/b");
		expect(applied).toBe(true);
		expect(patchCalls).toEqual([{ [WORKSPACES_KEY]: "/a" }]);
	});

	test("patches null when unpinning the last path", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a" })];
		const applied = await unpinWorkspace("/a");
		expect(applied).toBe(true);
		expect(patchCalls).toEqual([{ [WORKSPACES_KEY]: null }]);
	});

	test("is a no-op when the path is not in the list", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a" })];
		const applied = await unpinWorkspace("/b");
		expect(applied).toBe(false);
		expect(patchCalls).toEqual([]);
	});
});

// ── setDefaultWorkspace ─────────────────────────────────────────────────────

describe("setDefaultWorkspace", () => {
	test("pins the previous env-file default when it is different, unpinned, and env-file-sourced", async () => {
		listEnvEntries = [
			fakeEntry(DEFAULT_CWD_KEY, { masked: "/old" }),
			fakeEntry(WORKSPACES_KEY, { masked: "/a" }),
		];
		const applied = await setDefaultWorkspace("/new");
		expect(applied).toBe(true);
		expect(patchCalls).toHaveLength(1);
		expect(patchCalls[0]).toEqual({
			[DEFAULT_CWD_KEY]: "/new",
			[WORKSPACES_KEY]: "/a,/old",
		});
	});

	test("does not pin the previous default when the new default is the current default", async () => {
		listEnvEntries = [
			fakeEntry(DEFAULT_CWD_KEY, { masked: "/new" }),
			fakeEntry(WORKSPACES_KEY, { masked: "/a" }),
		];
		await setDefaultWorkspace("/new");
		expect(patchCalls).toHaveLength(1);
		expect(patchCalls[0]).toEqual({ [DEFAULT_CWD_KEY]: "/new" });
		expect(patchCalls[0]).not.toHaveProperty(WORKSPACES_KEY);
	});

	test("does not pin the previous default when it is not env-file-sourced (e.g. server default)", async () => {
		listEnvEntries = [
			fakeEntry(DEFAULT_CWD_KEY, { masked: "/old", source: "default" }),
			fakeEntry(WORKSPACES_KEY, { masked: "/a" }),
		];
		await setDefaultWorkspace("/new");
		expect(patchCalls).toHaveLength(1);
		expect(patchCalls[0]).toEqual({ [DEFAULT_CWD_KEY]: "/new" });
		expect(patchCalls[0]).not.toHaveProperty(WORKSPACES_KEY);
	});

	test("does not pin the previous default when it is already pinned", async () => {
		listEnvEntries = [
			fakeEntry(DEFAULT_CWD_KEY, { masked: "/old" }),
			fakeEntry(WORKSPACES_KEY, { masked: "/a,/old" }),
		];
		await setDefaultWorkspace("/new");
		expect(patchCalls).toHaveLength(1);
		expect(patchCalls[0]).toEqual({ [DEFAULT_CWD_KEY]: "/new" });
		expect(patchCalls[0]).not.toHaveProperty(WORKSPACES_KEY);
	});

	test("does not pin a previous default that is unset (treated as absent via rawValue gate)", async () => {
		// isSet=false masked "/old" must NOT be trusted as a real previous default.
		listEnvEntries = [
			fakeEntry(DEFAULT_CWD_KEY, { masked: "/old", isSet: false }),
			fakeEntry(WORKSPACES_KEY, { masked: "/a" }),
		];
		await setDefaultWorkspace("/new");
		expect(patchCalls).toHaveLength(1);
		expect(patchCalls[0]).toEqual({ [DEFAULT_CWD_KEY]: "/new" });
		expect(patchCalls[0]).not.toHaveProperty(WORKSPACES_KEY);
	});
});

// ── Guards: shell-set keys, invalid paths, patch wrapping ───────────────────

describe("guards", () => {
	test("rejects when workspaces are set in the launching shell", async () => {
		listEnvEntries = [fakeEntry(WORKSPACES_KEY, { masked: "/a", source: "process-env" })];
		await expect(pinWorkspace("/x")).rejects.toThrow("Set in the launching shell");
		expect(patchCalls).toEqual([]);
	});

	test("rejects when the default cwd is set in the launching shell", async () => {
		listEnvEntries = [fakeEntry(DEFAULT_CWD_KEY, { masked: "/old", source: "process-env" })];
		await expect(setDefaultWorkspace("/new")).rejects.toThrow("Set in the launching shell");
		expect(patchCalls).toEqual([]);
	});

	test("rejects whitespace-only paths", async () => {
		await expect(pinWorkspace("   ")).rejects.toThrow("Invalid workspace path");
		expect(patchCalls).toEqual([]);
	});

	test("rejects empty paths", async () => {
		await expect(unpinWorkspace("")).rejects.toThrow("Invalid workspace path");
		expect(patchCalls).toEqual([]);
	});

	test("rejects paths containing a comma", async () => {
		await expect(setDefaultWorkspace("/a,/b")).rejects.toThrow("Invalid workspace path");
		expect(patchCalls).toEqual([]);
	});

	test("wraps patch failures with the action label", async () => {
		patchEnvError = new Error("boom");
		await expect(pinWorkspace("/x")).rejects.toThrow("Failed to pin /x: boom");
	});
});

// ── Pure-helper round trip (same helpers the orchestrator uses) ─────────────

describe("workspace-list round trip", () => {
	test("addWorkspace of an empty list returns the added path", () => {
		expect(addWorkspace("", "/x")).toBe("/x");
		expect(addWorkspace(undefined, "/x")).toBe("/x");
	});

	test("removeWorkspace removes one path from a list", () => {
		expect(removeWorkspace("/x,/y", "/y")).toBe("/x");
	});
});
