/**
 * Tests for the prompt-queue lifecycle (T-88). Covers the three synthetic
 * events the bridge emits via the session_event channel — `prompt_queued`,
 * `queue_cleared` — plus the de-dup behavior that drops a queued bubble
 * when the SDK eventually emits the real user message_start it was waiting
 * on.
 */
import { describe, expect, test } from "bun:test";

import { applyEvent, initSession } from "./reducer";
import type { SessionUi } from "./types";

function fresh(): SessionUi {
	return initSession({
		sessionId: "s1",
		cwd: "/tmp/x",
		isStreaming: true,
		messages: [],
		todoPhases: [],
	});
}

function queueEvent(text: string, queuedId = `q-${text}`) {
	return { type: "prompt_queued", queuedId, text, behavior: "followUp" } as never;
}

function userMessageStart(text: string, synthetic = false) {
	return {
		type: "message_start",
		message: { role: "user", content: text, synthetic, timestamp: 1700000000000 },
	} as never;
}

describe("reducer queue lifecycle", () => {
	test("prompt_queued appends a QueuedPrompt with the server id", () => {
		const s1 = applyEvent(fresh(), queueEvent("first", "abc"));
		expect(s1.queuedPrompts).toHaveLength(1);
		expect(s1.queuedPrompts[0]).toMatchObject({
			id: "abc",
			text: "first",
			behavior: "followUp",
		});
		const s2 = applyEvent(s1, queueEvent("second", "def"));
		expect(s2.queuedPrompts.map((q) => q.id)).toEqual(["abc", "def"]);
	});

	test("real user message_start drops the first matching queued entry (FIFO)", () => {
		let s = fresh();
		s = applyEvent(s, queueEvent("alpha", "1"));
		s = applyEvent(s, queueEvent("beta", "2"));
		s = applyEvent(s, queueEvent("alpha", "3")); // duplicate text — drop the oldest

		s = applyEvent(s, userMessageStart("alpha"));
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["2", "3"]);
		// The real user message also lands in `messages` so the chat shows it.
		expect(s.messages.at(-1)).toMatchObject({ role: "user", text: "alpha", synthetic: false });
	});

	test("synthetic user message_start does NOT drop a queued entry", () => {
		// Slash-command round-trips emit synthetic user messages with the
		// command text. They didn't come from the composer queue, so they
		// must not consume a queued bubble even if the text happens to match.
		let s = fresh();
		s = applyEvent(s, queueEvent("/help", "z"));
		s = applyEvent(s, userMessageStart("/help", true));
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["z"]);
	});

	test("queue_cleared empties the queue", () => {
		let s = fresh();
		s = applyEvent(s, queueEvent("a"));
		s = applyEvent(s, queueEvent("b"));
		expect(s.queuedPrompts).toHaveLength(2);

		s = applyEvent(s, { type: "queue_cleared", cleared: { steering: 0, followUp: 2 } } as never);
		expect(s.queuedPrompts).toHaveLength(0);
	});

	test("queue_cleared on an already-empty queue is a no-op (returns same ref)", () => {
		const s = fresh();
		const next = applyEvent(s, { type: "queue_cleared", cleared: { steering: 0, followUp: 0 } } as never);
		expect(next).toBe(s);
	});

	test("non-matching user message leaves the queue untouched", () => {
		let s = fresh();
		s = applyEvent(s, queueEvent("hello", "h"));
		s = applyEvent(s, userMessageStart("something unrelated"));
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["h"]);
	});

	test("initSession seeds queuedPrompts as an empty array", () => {
		expect(fresh().queuedPrompts).toEqual([]);
	});
});

/**
 * T-106: bridge synthesizes `todo_phases_set` after every `todo_write`
 * `tool_execution_end` so the Inspector doesn't show stale todos between
 * SDK reminder ticks. Reducer must normalize the carried `todoPhases`
 * into the same shape `todo_reminder` produces, and must coexist with
 * the existing reminder path without one stomping the other.
 */
describe("reducer todo_phases_set (T-106)", () => {
	test("replaces todoPhases with the carried snapshot, normalized", () => {
		let s = fresh();
		s = applyEvent(s, {
			type: "todo_phases_set",
			todoPhases: [
				{
					id: "phase-1",
					name: "Merge",
					tasks: [
						{ id: "t1", content: "Stage A", status: "completed" },
						{ id: "t2", content: "Stage B", status: "in_progress" },
					],
				},
			],
		} as never);
		expect(s.todoPhases).toHaveLength(1);
		expect(s.todoPhases[0]!.name).toBe("Merge");
		expect(s.todoPhases[0]!.tasks.map((t) => t.status)).toEqual(["completed", "in_progress"]);
	});

	test("empty array clears todoPhases", () => {
		let s = fresh();
		s = applyEvent(s, {
			type: "todo_phases_set",
			todoPhases: [{ name: "phase", tasks: [{ content: "x", status: "pending" }] }],
		} as never);
		expect(s.todoPhases).toHaveLength(1);
		s = applyEvent(s, { type: "todo_phases_set", todoPhases: [] } as never);
		expect(s.todoPhases).toEqual([]);
	});

	test("missing todoPhases payload is treated as empty (defensive)", () => {
		let s = fresh();
		s = applyEvent(s, { type: "todo_phases_set" } as never);
		expect(s.todoPhases).toEqual([]);
	});

	test("does not interfere with todo_reminder's existing wrap-once shape", () => {
		let s = fresh();
		// SDK-style reminder: single phase value (NOT wrapped)
		s = applyEvent(s, {
			type: "todo_reminder",
			todos: { name: "from-reminder", tasks: [{ content: "x", status: "pending" }] },
		} as never);
		expect(s.todoPhases[0]!.name).toBe("from-reminder");
		// Synthetic event then overrides cleanly with the canonical shape
		s = applyEvent(s, {
			type: "todo_phases_set",
			todoPhases: [{ name: "from-sync", tasks: [{ content: "y", status: "completed" }] }],
		} as never);
		expect(s.todoPhases[0]!.name).toBe("from-sync");
	});
});

describe("reducer queue_state event", () => {
	test("replaces queuedPrompts wholesale with the broadcast list", () => {
		let s = fresh();
		s = applyEvent(s, queueEvent("a", "1"));
		s = applyEvent(s, queueEvent("b", "2"));
		s = applyEvent(s, queueEvent("c", "3"));

		s = applyEvent(s, {
			type: "queue_state",
			queue: [
				{ id: "1", text: "a", behavior: "followUp", queuedAt: 1 },
				{ id: "3", text: "c", behavior: "followUp", queuedAt: 3 },
			],
		} as never);
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["1", "3"]);
	});

	test("returns the same state ref when the broadcast queue is structurally identical", () => {
		let s = fresh();
		s = applyEvent(s, queueEvent("a", "1"));
		const before = s;
		s = applyEvent(s, {
			type: "queue_state",
			queue: [{ id: "1", text: "a", behavior: "followUp", queuedAt: 1 }],
		} as never);
		expect(s).toBe(before);
	});

	test("queue_state with edited text on the same id updates that entry only", () => {
		let s = fresh();
		s = applyEvent(s, queueEvent("draft", "x"));
		s = applyEvent(s, {
			type: "queue_state",
			queue: [{ id: "x", text: "polished", behavior: "followUp", queuedAt: 1 }],
		} as never);
		expect(s.queuedPrompts[0]).toMatchObject({ id: "x", text: "polished" });
	});

	test("malformed queue entries (no id) are dropped, not crashed on", () => {
		const s = applyEvent(fresh(), {
			type: "queue_state",
			queue: [
				{ text: "ghost", behavior: "followUp" },
				{ id: "ok", text: "kept", behavior: "followUp", queuedAt: 1 },
			],
		} as never);
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["ok"]);
	});
});

describe("reducer queuedPrompts snapshot hydration", () => {
	test("initSession hydrates queuedPrompts from snapshot when present", () => {
		const s = initSession({
			sessionId: "s1",
			cwd: "/tmp/x",
			isStreaming: true,
			messages: [],
			todoPhases: [],
			queuedPrompts: [
				{ id: "k1", text: "first", behavior: "followUp", queuedAt: 1 },
				{ id: "k2", text: "second", behavior: "steer", queuedAt: 2 },
			],
		});
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["k1", "k2"]);
		expect(s.queuedPrompts[1]?.behavior).toBe("steer");
	});
});

describe("optimistic bubble — steer lifecycle", () => {
	function sticky(): SessionUi {
		const s = fresh();
		return applyEvent(s, {
			type: "optimistic_bubble_set",
			kind: "steer",
			id: "ob-1",
			text: "steer this",
			sentAt: 1700000000001,
		} as never);
	}

	test("optimistic_bubble_set stores a steer bubble with its payload", () => {
		const s = sticky();
		expect(s.optimisticBubble).toMatchObject({
			kind: "steer",
			id: "ob-1",
			text: "steer this",
			sentAt: 1700000000001,
		});
	});

	test("prompt_queued echo (behavior steer) clears the matching steer bubble and appends a queued entry", () => {
		let s = sticky();
		s = applyEvent(
			s,
			{ type: "prompt_queued", queuedId: "q-steer", text: "steer this", behavior: "steer" } as never,
		);
		expect(s.optimisticBubble).toBeNull();
		expect(s.queuedPrompts).toHaveLength(1);
		expect(s.queuedPrompts[0]).toMatchObject({ id: "q-steer", behavior: "steer" });
	});

	test("real user message_start clears the matching steer bubble", () => {
		let s = sticky();
		s = applyEvent(s, userMessageStart("steer this"));
		expect(s.optimisticBubble).toBeNull();
		expect(s.messages.at(-1)).toMatchObject({ role: "user", text: "steer this" });
	});

	test("turn_end clears the steer bubble", () => {
		let s = sticky();
		s = applyEvent(s, { type: "turn_end" } as never);
		expect(s.optimisticBubble).toBeNull();
		expect(s.status).toBe("idle");
	});

	test("agent_end clears the steer bubble", () => {
		let s = sticky();
		s = applyEvent(s, { type: "agent_end" } as never);
		expect(s.optimisticBubble).toBeNull();
	});

	test("queue_cleared clears the steer bubble", () => {
		let s = sticky();
		s = applyEvent(s, { type: "queue_cleared", cleared: { steering: 1, followUp: 0 } } as never);
		expect(s.optimisticBubble).toBeNull();
	});

	test("non-matching prompt_queued echo does NOT clear the steer bubble", () => {
		let s = sticky();
		s = applyEvent(
			s,
			{ type: "prompt_queued", queuedId: "q-other", text: "something else entirely", behavior: "steer" } as never,
		);
		expect(s.optimisticBubble).not.toBeNull();
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["q-other"]);
	});
});

describe("optimistic bubble — user lifecycle", () => {
	test("optimistic_bubble_set stores a user bubble with images", () => {
		const s = applyEvent(fresh(), {
			type: "optimistic_bubble_set",
			kind: "user",
			id: "ob-user",
			text: "hello",
			images: [{ data: "Zm9v", mimeType: "image/png" }],
			sentAt: 1700000000002,
		} as never);
		expect(s.optimisticBubble).toMatchObject({
			kind: "user",
			id: "ob-user",
			text: "hello",
		});
		expect(s.optimisticBubble?.images).toHaveLength(1);
	});

	test("empty/whitespace text clears the bubble", () => {
		let s = applyEvent(fresh(), {
			type: "optimistic_bubble_set",
			kind: "user",
			id: "ob-1",
			text: "keep me",
		} as never);
		expect(s.optimisticBubble).not.toBeNull();
		s = applyEvent(s, { type: "optimistic_bubble_set", text: "   " } as never);
		expect(s.optimisticBubble).toBeNull();
	});

	test("prompt_queued followUp echo clears the user bubble", () => {
		let s = applyEvent(fresh(), {
			type: "optimistic_bubble_set",
			kind: "user",
			id: "ob-1",
			text: "hello",
		} as never);
		s = applyEvent(s, queueEvent("hello", "q-1"));
		expect(s.optimisticBubble).toBeNull();
		expect(s.queuedPrompts.map((q) => q.id)).toEqual(["q-1"]);
	});

	test("synthetic user message_start does NOT clear the user bubble", () => {
		let s = applyEvent(fresh(), {
			type: "optimistic_bubble_set",
			kind: "user",
			id: "ob-1",
			text: "/help",
		} as never);
		s = applyEvent(s, userMessageStart("/help", true));
		expect(s.optimisticBubble).not.toBeNull();
	});
});

describe("session_updated external preservation", () => {
	test("snapshot without external preserves prior state.external (true)", () => {
		const state: SessionUi = initSession({
			sessionId: "s1",
			cwd: "/tmp/x",
			isStreaming: true,
			messages: [],
			todoPhases: [],
			external: true,
		});
		const next = applyEvent(state, {
			type: "session_updated",
			snapshot: {
				sessionId: "s1",
				sessionName: "renamed",
				thinkingLevel: "high",
				model: "m",
				// no `external` field — must NOT clobber the prior true
			},
		} as never);
		expect(next.external).toBe(true);
		expect(next.sessionName).toBe("renamed");
	});

	test("snapshot with external: true sets it (prior undefined)", () => {
		const state = fresh(); // no external — undefined
		expect(state.external).toBeUndefined();
		const next = applyEvent(state, {
			type: "session_updated",
			snapshot: { sessionId: "s1", sessionName: "x", thinkingLevel: "low", model: "m", external: true },
		} as never);
		expect(next.external).toBe(true);
	});

	test("snapshot with external: false wins over prior true (explicit false)", () => {
		const state: SessionUi = initSession({
			sessionId: "s1",
			cwd: "/tmp/x",
			isStreaming: true,
			messages: [],
			todoPhases: [],
			external: true,
		});
		const next = applyEvent(state, {
			type: "session_updated",
			snapshot: { sessionId: "s1", sessionName: "x", thinkingLevel: "low", model: "m", external: false },
		} as never);
		expect(next.external).toBe(false);
	});

	test("session_updated with no snapshot returns state unchanged", () => {
		const state = fresh();
		const next = applyEvent(state, { type: "session_updated" } as never);
		expect(next).toBe(state);
	});
});
