/**
 * session_disposed broadcast contract.
 *
 * Four honest hermetic tests:
 *   1. tailJsonl fires `onDeleted` — and nothing else — when the file is
 *      deleted mid-tail (the archived/disposed case).
 *   2. InProcessSessionHandle.dispose() broadcasts a session_disposed frame
 *      exactly once, even when called twice.
 *   3. TailerSessionHandle fires exactly one session_disposed frame when its
 *      file is deleted mid-tail — the read-only external-session path — and
 *      dispose() afterwards is a guarded no-op (no double frame).
 *   4. broadcastBus fans a session_disposed frame out to subscribers — the
 *      same path the WS hub relays (heartbeat.test.ts proves the hub wiring).
 *
 * No real SDK sessions: handles are constructed with minimal stubs (the
 * constructor only stores args and dispose() only calls session.dispose(),
 * onDisposeCallback() and broadcastBus). No real WS connections.
 */
import { afterEach, describe, expect, test, vi } from "bun:test";
import { mkdtempSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { broadcastBus, type BroadcastFrame } from "./broadcast-bus.ts";
import { tailJsonl } from "./jsonl-tailer.ts";
import { InProcessSessionHandle, TailerSessionHandle } from "./bridge/in-process.ts";

describe("session_disposed broadcast", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	test("tailJsonl fires onDeleted (and nothing else) when the file is deleted mid-tail", () => {
		vi.useFakeTimers();
		const dir = mkdtempSync(path.join(tmpdir(), "deck-disposed-"));
		const file = path.join(dir, "session.jsonl");
		writeFileSync(file, JSON.stringify({ type: "session", id: "x", title: "X", cwd: "/tmp", timestamp: "2026-01-01" }) + "\n");

		let deleted = false;
		let events = 0;
		let errors = 0;
		const teardown = tailJsonl(file, {
			onEvent: () => { events += 1; },
			onError: () => { errors += 1; },
			onDeleted: () => { deleted = true; },
		});

		// Initial tick (50ms) just observes size; then the file is deleted and
		// the next poll (500ms) hits ENOENT → teardown + onDeleted.
		vi.advanceTimersByTime(50);
		unlinkSync(file);
		vi.advanceTimersByTime(500);
		teardown();

		expect(deleted).toBe(true);
		expect(events).toBe(0); // the deleted file never yields an event
		expect(errors).toBe(0); // ENOENT is a deliberate branch, not a failure
	});

	test("InProcessSessionHandle.dispose() broadcasts session_disposed exactly once", async () => {
		const frames: BroadcastFrame[] = [];
		const unsub = broadcastBus.subscribe((f) => {
			if (f.type === "session_disposed") frames.push(f);
		});
		try {
			const handle = new InProcessSessionHandle({
				session: { dispose: async () => {} } as never,
				sessionManager: {} as never,
				cwd: "/tmp",
				sessionId: "s1",
				getModelRegistry: async () => ({}) as never,
				planBridge: {} as never,
				onDispose: () => {},
			});
			await handle.dispose();
			await handle.dispose(); // second call: guard, no double broadcast

			expect(frames).toHaveLength(1);
			expect(frames[0]).toMatchObject({ type: "session_disposed", sessionId: "s1" });
		} finally {
			unsub();
		}
	});

	test("TailerSessionHandle broadcasts exactly one session_disposed when the file is deleted mid-tail (and dispose() afterwards is a no-op)", async () => {
		vi.useFakeTimers();
		const dir = mkdtempSync(path.join(tmpdir(), "deck-tail-disposed-"));
		const file = path.join(dir, "session.jsonl");
		writeFileSync(
			file,
			JSON.stringify({ type: "session", id: "ext1", title: "X", cwd: "/tmp", timestamp: "2026-01-01" }) + "\n",
		);

		const frames: BroadcastFrame[] = [];
		const unsub = broadcastBus.subscribe((f) => {
			if (f.type === "session_disposed") frames.push(f);
		});
		let disposeCallbacks = 0;
		try {
			const handle = new TailerSessionHandle({
				sessionPath: file,
				sessionId: "ext1",
				cwd: "/tmp",
				onDispose: () => { disposeCallbacks += 1; },
			});
			// Subscribing starts the tail (the handle is lazy).
			handle.subscribe(() => {});

			// Let the tailer make its initial tick, then delete the file. The next
			// poll hits ENOENT → onTailDeleted → one broadcast.
			vi.advanceTimersByTime(50);
			unlinkSync(file);
			vi.advanceTimersByTime(500);

			// After the tail already broadcast, dispose() must be a guarded no-op.
			await handle.dispose();

			expect(frames).toHaveLength(1);
			expect(frames[0]).toMatchObject({ type: "session_disposed", sessionId: "ext1" });
			expect(disposeCallbacks).toBe(1);
		} finally {
			unsub();
		}
	});

	test("broadcastBus fans session_disposed out to subscribers (hub relay path)", () => {
		const frames: BroadcastFrame[] = [];
		const unsub = broadcastBus.subscribe((f) => frames.push(f));
		try {
			broadcastBus.broadcast({ type: "session_disposed", sessionId: "s2" });
			const f = frames.find((x) => x.type === "session_disposed");
			expect(f).toBeDefined();
			expect(f && f.type === "session_disposed" ? f.sessionId : undefined).toBe("s2");
		} finally {
			unsub();
		}
	});
});
