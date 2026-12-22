/**
 * Paired test for the store's takeOverSession fallback (narrow PR #34):
 * deck-owned takeover first, read-only watch on a live session, rethrow
 * on other failures. No DOM: the store is exercised with a mocked ./api.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";

let createSessionImpl: (opts: {
	cwd: string;
	resumeFromPath?: string;
	external?: boolean;
}) => Promise<{ sessionId: string; warning?: string }>;

mock.module("./api", () => ({
	api: {
		createSession: (opts: {
			cwd: string;
			resumeFromPath?: string;
			external?: boolean;
		}) => createSessionImpl(opts),
		// createSession fires background refreshes; stub the unused ones.
		listWorkspaces: () => Promise.resolve({ workspaces: [], defaultCwd: "" }),
		listSessions: () => Promise.resolve({ sessions: [] }),
		listWorktrees: () => Promise.resolve({ worktrees: [], root: "" }),
	},
	// Mirror of the real ApiError shape (status/path/payload + code getter).
	ApiError: class ApiError extends Error {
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
	},
}));

const { useStore } = await import("./store");
const { ApiError } = await import("./api");

beforeEach(() => {
	useStore.setState({
		sessionsById: {},
		subscribed: new Set<string>(),
		activeId: undefined,
		lastCreateWarning: null,
		sessions: [],
	});
	createSessionImpl = async () => ({ sessionId: "deck-owned" });
});

describe("takeOverSession", () => {
	test("returns the deck-owned id on success without setting a warning", async () => {
		const id = await useStore.getState().takeOverSession({
			cwd: "/repo",
			resumeFromPath: "/tmp/s.jsonl",
		});
		expect(id).toBe("deck-owned");
		expect(useStore.getState().lastCreateWarning).toBe(null);
		expect(useStore.getState().activeId).toBe("deck-owned");
	});

	test("falls back to a read-only watch on session-live and sets the warning", async () => {
		const seen: Array<{ cwd: string; resumeFromPath?: string; external?: boolean }> = [];
		createSessionImpl = async (opts) => {
			seen.push(opts);
			if (seen.length === 1)
				throw new ApiError(409, "/sessions", JSON.stringify({ code: "session-live" }));
			return { sessionId: "watch" };
		};
		const id = await useStore.getState().takeOverSession({
			cwd: "/repo",
			resumeFromPath: "/tmp/s.jsonl",
		});
		expect(id).toBe("watch");
		expect(seen.length).toBe(2);
		// createSession only forwards a truthy external flag — the deck-owned
		// first attempt is sent with the flag omitted, the fallback with true.
		expect(seen[0]!.external).toBeUndefined();
		expect(seen[1]!.external).toBe(true);
		expect(seen[1]!.resumeFromPath).toBe("/tmp/s.jsonl");
		expect(useStore.getState().lastCreateWarning).toBe(
			"Session is live — switched to read-only watch mode. Take over once the external process exits.",
		);
	});

	test("rethrows non-session-live errors without falling back", async () => {
		const failure = new ApiError(500, "/sessions", JSON.stringify({ code: "internal" }));
		let calls = 0;
		createSessionImpl = async () => {
			calls += 1;
			throw failure;
		};
		await expect(
			useStore.getState().takeOverSession({ cwd: "/repo" }),
		).rejects.toBe(failure);
		expect(calls).toBe(1);
		expect(useStore.getState().lastCreateWarning).toBe(null);
	});
});
