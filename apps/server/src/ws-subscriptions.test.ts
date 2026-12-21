/**
 * Tests for the WsHub subscribe/unsubscribe/broadcast cycle (Tier 2).
 *
 * The hub is wired to the shared BroadcastBus at construction (heartbeat.test.ts
 * covers the heartbeat path). This file covers the subscription-lifecycle
 * logic the heartbeat test does NOT touch:
 *   - onOpen sends a hello frame
 *   - ping -> pong
 *   - subscribe -> subscribed frame + bridge tracked
 *   - session event mirrored to the subscriber
 *   - subscribe to unknown session -> error frame, no tracking
 *   - unsubscribe -> unsubscribed frame + bridge tracked
 *   - onClose tears down every subscription + tracking
 *
 * The hub uses a plain object with a `.send` method; the test's fake WebSocket
 * records JSON frames so we can assert on the wire without Bun.serve.
 */

import { describe, expect, test } from "bun:test";

import type { AgentSessionEventJson } from "@omp-deck/protocol";
import type { AgentBridge, EventListener, SessionHandle } from "./bridge/types.ts";
import { WsHub, type ConnectionData } from "./ws.ts";

// ─── fake WebSocket + stub bridge ───────────────────────────────────────────

interface FakeWs {
	data: ConnectionData;
	frames: any[];
	send(payload: string): void;
}

function makeFakeWs(connectionId = "conn_test"): FakeWs {
	const frames: any[] = [];
	const ws: FakeWs = {
		data: { connectionId, subscriptions: new Map() },
		frames,
		send(payload: string) {
			frames.push(JSON.parse(payload));
		},
	};
	return ws;
}

function makeStubBridge() {
	const added = new Map<string, string[]>(); // sessionId -> connectionIds
	const removed = new Map<string, string[]>();
	const subscribers = new Map<string, Set<EventListener>>();
	let sessionHandle: SessionHandle | undefined;

	const bridge = {
		getSession(sessionId: string) {
			if (!sessionHandle || sessionHandle.sessionId !== sessionId) return undefined;
			return sessionHandle;
		},
		trackSubscriberAdded(sessionId: string, connectionId: string) {
			const list = added.get(sessionId) ?? [];
			list.push(connectionId);
			added.set(sessionId, list);
		},
		trackSubscriberRemoved(sessionId: string, connectionId: string) {
			const list = removed.get(sessionId) ?? [];
			list.push(connectionId);
			removed.set(sessionId, list);
		},
		bumpActivity() {},
		subscribeUiFrames() {
			return () => {};
		},
		subscribePlanModeFrames() {
			return () => {};
		},
	} as unknown as AgentBridge & {
		added: Map<string, string[]>;
		removed: Map<string, string[]>;
	};

	(bridge as any).added = added;
	(bridge as any).removed = removed;

	return {
		bridge,
		setSession(handle: SessionHandle | undefined) {
			sessionHandle = handle;
		},
		emitSessionEvent(sessionId: string, event: AgentSessionEventJson) {
			const set = subscribers.get(sessionId);
			if (!set) return;
			for (const listener of set) listener(event);
		},
		subscribeHandle(handle: SessionHandle) {
			// Wire the hub's `handle.subscribe(listener)` call to our registry.
			handle.subscribe = (listener: EventListener) => {
				const set = subscribers.get(handle.sessionId) ?? new Set();
				set.add(listener);
				subscribers.set(handle.sessionId, set);
				return () => {
					set.delete(listener);
				};
			};
		},
	};
}

function makeSessionHandle(sessionId: string): SessionHandle {
	const handle = {
		sessionId,
		isResumed: false,
		sessionFile: undefined,
		cwd: "/tmp",
		subscribe: () => () => {},
		snapshot: () => ({ sessionId, messages: [], title: "t" }),
		prompt: async () => {},
		isStreamingNow: () => false,
		queuedMessageCount: () => 0,
		clearQueue: () => ({ steering: 0, followUp: 0 }),
		getQueueSnapshot: () => [],
		cancelQueuedById: async () => false,
		editQueuedById: async () => false,
		dispatchDeckSlashCommand: async () => ({ kind: "consumed" }),
		dispatchSlashCommand: async () => ({ kind: "consumed" }),
	} as unknown as SessionHandle;
	return handle;
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("WsHub subscription lifecycle", () => {
	test("onOpen sends a hello frame", () => {
		const { bridge } = makeStubBridge();
		const hub = new WsHub(bridge);
		const ws = makeFakeWs();
		try {
			hub.onOpen(ws as never);
			expect(ws.frames.some((f) => f.type === "hello")).toBe(true);
			const hello = ws.frames.find((f) => f.type === "hello");
			expect(hello.connectionId).toBe(ws.data.connectionId);
		} finally {
			hub.dispose();
		}
	});

	test("ping -> pong", async () => {
		const { bridge } = makeStubBridge();
		const hub = new WsHub(bridge);
		const ws = makeFakeWs();
		try {
			hub.onOpen(ws as never);
			await hub.onMessage(ws as never, JSON.stringify({ type: "ping" }));
			expect(ws.frames.some((f) => f.type === "pong")).toBe(true);
		} finally {
			hub.dispose();
		}
	});

	test("subscribe to known session -> subscribed frame + tracking", async () => {
		const { bridge, setSession, subscribeHandle, emitSessionEvent } = makeStubBridge();
		const hub = new WsHub(bridge);
		const sessionId = "sess_abc";
		const handle = makeSessionHandle(sessionId);
		subscribeHandle(handle);
		setSession(handle);

		const ws = makeFakeWs();
		try {
			hub.onOpen(ws as never);
			ws.frames.length = 0; // drop hello
			await hub.onMessage(ws as never, JSON.stringify({ type: "subscribe", sessionId }));

			const sub = ws.frames.find((f) => f.type === "subscribed");
			expect(sub).toBeDefined();
			expect(sub.sessionId).toBe(sessionId);
			expect(ws.data.subscriptions.has(sessionId)).toBe(true);
			expect((bridge as any).added.get(sessionId)).toContain(ws.data.connectionId);

			// Session events are mirrored to the subscriber.
			emitSessionEvent(sessionId, { type: "snapshot", kind: "snapshot", message: "hello" });
			const mirrored = ws.frames.find((f) => f.type === "session_event");
			expect(mirrored).toBeDefined();
			expect(mirrored.sessionId).toBe(sessionId);
		} finally {
			hub.dispose();
		}
	});

	test("subscribe to unknown session -> error frame, no tracking", async () => {
		const { bridge, setSession } = makeStubBridge();
		setSession(undefined);
		const hub = new WsHub(bridge);
		const ws = makeFakeWs();
		try {
			hub.onOpen(ws as never);
			ws.frames.length = 0;
			await hub.onMessage(ws as never, JSON.stringify({ type: "subscribe", sessionId: "sess_missing" }));

			const err = ws.frames.find((f) => f.type === "error");
			expect(err).toBeDefined();
			expect(err.sessionId).toBe("sess_missing");
			expect(ws.data.subscriptions.has("sess_missing")).toBe(false);
			expect((bridge as any).added.get("sess_missing")).toBeUndefined();
		} finally {
			hub.dispose();
		}
	});

	test("unsubscribe -> unsubscribed frame + tracking removed", async () => {
		const { bridge, setSession, subscribeHandle } = makeStubBridge();
		const hub = new WsHub(bridge);
		const sessionId = "sess_xyz";
		const handle = makeSessionHandle(sessionId);
		subscribeHandle(handle);
		setSession(handle);

		const ws = makeFakeWs();
		try {
			hub.onOpen(ws as never);
			ws.frames.length = 0;
			await hub.onMessage(ws as never, JSON.stringify({ type: "subscribe", sessionId }));
			ws.frames.length = 0;
			await hub.onMessage(ws as never, JSON.stringify({ type: "unsubscribe", sessionId }));

			const unsubscribed = ws.frames.find((f) => f.type === "unsubscribed");
			expect(unsubscribed).toBeDefined();
			expect(unsubscribed.sessionId).toBe(sessionId);
			expect(ws.data.subscriptions.has(sessionId)).toBe(false);
			expect((bridge as any).removed.get(sessionId)).toContain(ws.data.connectionId);
		} finally {
			hub.dispose();
		}
	});

	test("onClose tears down every subscription + tracking", async () => {
		const { bridge, setSession, subscribeHandle } = makeStubBridge();
		const hub = new WsHub(bridge);
		const sessionId = "sess_close";
		const handle = makeSessionHandle(sessionId);
		subscribeHandle(handle);
		setSession(handle);

		const ws = makeFakeWs();
		try {
			hub.onOpen(ws as never);
			await hub.onMessage(ws as never, JSON.stringify({ type: "subscribe", sessionId }));
			expect(ws.data.subscriptions.has(sessionId)).toBe(true);

			hub.onClose(ws as never);

			expect(ws.data.subscriptions.has(sessionId)).toBe(false);
			expect((bridge as any).removed.get(sessionId)).toContain(ws.data.connectionId);
		} finally {
			hub.dispose();
		}
	});
});
