import { beforeEach, describe, expect, test } from "bun:test";

import { dispatchFrame, useStore } from "./store";
import { initSession } from "./reducer";

beforeEach(() => {
	useStore.setState({
		sessionsById: {},
		subscribed: new Set<string>(),
		activeId: undefined,
		pendingDialogs: {},
	});
});

function seedSession(id: string) {
	useStore.setState((s) => ({
		sessionsById: {
			...s.sessionsById,
			[id]: initSession({
				sessionId: id,
				cwd: "/tmp",
				isStreaming: false,
				messages: [],
				todoPhases: [],
			}),
		},
	}));
}

function seedDialog(id: string) {
	const dialog = {
		type: "ext_ui_dialog_open",
		sessionId: id,
		dialogId: "d1",
		kind: "confirm",
		prompt: "Proceed?",
	} as const;
	useStore.setState((s) => ({
		pendingDialogs: { ...s.pendingDialogs, [id]: dialog },
	}));
}

function seedAll(id: string) {
	seedSession(id);
	useStore.setState((s) => ({
		subscribed: new Set(s.subscribed).add(id),
		activeId: id,
	}));
	seedDialog(id);
}

describe("error-eviction", () => {
	test("frame with no sessionId is a no-op", () => {
		seedAll("s1");
		const before = {
			sessionsById: useStore.getState().sessionsById,
			subscribed: new Set(useStore.getState().subscribed),
			activeId: useStore.getState().activeId,
			pendingDialogs: useStore.getState().pendingDialogs,
		};

		dispatchFrame({ type: "error", error: "session not active" });

		const after = useStore.getState();
		expect(after.sessionsById).toBe(before.sessionsById);
		expect([...after.subscribed]).toEqual([...before.subscribed]);
		expect(after.activeId).toBe(before.activeId);
		expect(after.pendingDialogs).toBe(before.pendingDialogs);
	});

	test("exact literal on a fully tracked session evicts everything", () => {
		seedAll("s1");

		dispatchFrame({ type: "error", sessionId: "s1", error: "session not active" });

		const after = useStore.getState();
		expect(after.sessionsById.s1).toBeUndefined();
		expect(after.subscribed.has("s1")).toBe(false);
		expect(after.activeId).toBeUndefined();
		expect(after.pendingDialogs.s1).toBeUndefined();
	});

	test("exact literal on a row-less session evicts stale subscribed + pendingDialogs", () => {
		// No sessionsById entry — prove the eviction path has no row gate.
		useStore.setState({
			subscribed: new Set(["ghost"]),
			pendingDialogs: {
				ghost: {
					type: "ext_ui_dialog_open",
					sessionId: "ghost",
					dialogId: "d1",
					kind: "confirm",
					prompt: "Proceed?",
				},
			},
		});

		dispatchFrame({ type: "error", sessionId: "ghost", error: "session not active" });

		const after = useStore.getState();
		expect(after.sessionsById.ghost).toBeUndefined();
		expect(after.subscribed.has("ghost")).toBe(false);
		expect(after.pendingDialogs.ghost).toBeUndefined();
		expect(after.activeId).toBeUndefined();
	});

	test("exact literal on non-active session leaves other session and activeId intact", () => {
		seedSession("s1");
		seedSession("s2");
		useStore.setState({
			subscribed: new Set(["s1", "s2"]),
			activeId: "s2",
		});
		seedDialog("s1");

		dispatchFrame({ type: "error", sessionId: "s1", error: "session not active" });

		const after = useStore.getState();
		expect(after.sessionsById.s1).toBeUndefined();
		expect(after.subscribed.has("s1")).toBe(false);
		expect(after.pendingDialogs.s1).toBeUndefined();
		expect(after.sessionsById.s2).toBeDefined();
		expect(after.subscribed.has("s2")).toBe(true);
		expect(after.activeId).toBe("s2");
	});

	test("operational failure on tracked session sets lastError with no eviction", () => {
		seedAll("s1");

		dispatchFrame({ type: "error", sessionId: "s1", error: "prompt failed: something" });

		const after = useStore.getState();
		expect(after.sessionsById.s1?.lastError).toBe("prompt failed: something");
		expect(after.subscribed.has("s1")).toBe(true);
		expect(after.activeId).toBe("s1");
		expect(after.pendingDialogs.s1).toBeDefined();
	});

	test("near-literal error string is NOT evicted; lastError path only", () => {
		seedAll("s1");

		dispatchFrame({ type: "error", sessionId: "s1", error: "session not active " });

		const after = useStore.getState();
		expect(after.sessionsById.s1?.lastError).toBe("session not active ");
		expect(after.subscribed.has("s1")).toBe(true);
		expect(after.activeId).toBe("s1");
		expect(after.pendingDialogs.s1).toBeDefined();
	});

	test("session_disposed on a fully tracked session evicts everything", () => {
		seedAll("s1");

		dispatchFrame({ type: "session_disposed", sessionId: "s1" });

		const after = useStore.getState();
		expect(after.sessionsById.s1).toBeUndefined();
		expect(after.subscribed.has("s1")).toBe(false);
		expect(after.activeId).toBeUndefined();
		expect(after.pendingDialogs.s1).toBeUndefined();
	});
});
