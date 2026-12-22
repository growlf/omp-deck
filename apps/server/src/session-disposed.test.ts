/**
 * P6 session_disposed broadcast contract.
 *
 * Three honest hermetic tests:
 *   1. tailJsonl fires `onDeleted` — and nothing else — when the file is
 *      deleted mid-tail (the archived/disposed case).
 *   2. InProcessSessionHandle.dispose() broadcasts a session_disposed frame
 *      exactly once, even when called twice.
 *   3. broadcastBus fans a session_disposed frame out to subscribers — the
 *      same path the WS hub relays (heartbeat.test.ts proves the hub wiring).
 *
 * No real SDK sessions: the handle is constructed with a minimal runtime stub
 * (the constructor only stores args and dispose() only calls session.dispose()
 * and onDisposeCallback()). No real WS connections.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { broadcastBus, type BroadcastFrame } from "./broadcast-bus.ts";
import { tailJsonl } from "./jsonl-tailer.ts";
import { InProcessSessionHandle } from "./bridge/in-process.ts";

describe("P6: session_disposed broadcast", () => {
	test("tailJsonl fires onDeleted (and nothing else) when the file is deleted mid-tail", async () => {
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

		// Let the tailer make its initial tick, then delete the file. The next
		// poll hits ENOENT → teardown + onDeleted.
		await new Promise((r) => setTimeout(r, 150));
		unlinkSync(file);

		const deadline = Date.now() + 2500;
		while (!deleted && Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, 100));
		}
		teardown();

		expect(deleted).toBe(true);
		expect(events).toBe(0);
		expect(errors).toBe(0);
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
