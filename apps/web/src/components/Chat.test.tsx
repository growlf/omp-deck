/**
 * Chat watch-banner render tests.
 *
 * bun's renderToString never runs effects and freezes the initial store
 * snapshot, so the banner is tested in isolation: WatchBanner takes
 * takeOverSession as an explicit prop (the no-store pattern — see Chat.tsx),
 * and Chat(no session) renders the picker. The external-gating in Chat()
 * (session.external === true → banner) is static and not seeded here.
 * Clicks aren't testable: no DOM in bun test, renderToString drops handlers.
 */
import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { SessionUi } from "@/lib/types";
import { Chat, WatchBanner } from "./Chat";

function session(overrides: Partial<SessionUi> = {}): SessionUi {
	return {
		sessionId: "ext-1",
		cwd: "/tmp/work",
		sessionFile: "/tmp/work/ext-1.jsonl",
		sessionName: "External Live",
		messages: [],
		toolCalls: {},
		todoPhases: [],
		status: "idle",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: 0,
		},
		turnCount: 0,
		queuedPrompts: [],
		external: true,
		...overrides,
	};
}

function stubTakeOver(): Promise<string> {
	return Promise.resolve("sess-new");
}

describe("Chat — watch banner", () => {
	test("external session renders the banner with the take-over affordance", () => {
		const html = renderToString(
			React.createElement(WatchBanner, { session: session(), takeOverSession: stubTakeOver }),
		);
		expect(html).toContain("Watching live session — read-only");
		expect(html).toContain("Take over");
		// Lease probe never runs under renderToString — banner stays in the
		// "unknown" state, no live chip.
		expect(html).toContain("Owner unknown");
		expect(html).not.toContain(">live<");
	});

	test("no active session renders the picker (Chat-level banner gating is static)", () => {
		const html = renderToString(React.createElement(Chat));
		expect(html).toContain("Start a session");
		expect(html).not.toContain("Watching live session — read-only");
	});
});
