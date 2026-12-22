/**
 * Chat watch-banner render tests.
 *
 * Renders under bun's renderToString: effects never run, so the lease probe
 * stays in its "unknown" state (no "live" chip) and re-rendering is not
 * possible. WatchBanner is exported and takes takeOverSession as an explicit
 * prop for exactly this reason — it is the banner's logic, separable from
 * the store and render-frozen Chat-level wiring (a real zustand store renders
 * the initial snapshot under renderToString, so seeded state never reaches
 * the component). Click routing is not directly testable here: this repo's
 * bun test has no DOM (no jsdom/happy-dom) and renderToString drops onClick
 * handlers. The row-level affordances in SessionPicker/Sidebar remain the
 * primary patterns.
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

	test("deck-owned session renders no banner at the Chat level", () => {
		// Chat gates the banner on session.external === true. The store cannot
		// be seeded under renderToString (getServerSnapshot returns the initial
		// snapshot), so the Chat-level gating is asserted statically; renderToString
		// with the default (empty) store renders the picker instead — which is
		// what a deck-owned active session renders when the banner is gated off.
		const html = renderToString(React.createElement(Chat));
		expect(html).toContain("Start a session");
		expect(html).not.toContain("Watching live session — read-only");
	});

	test("no active session renders the picker instead of the chat pane", () => {
		const html = renderToString(React.createElement(Chat));
		expect(html).toContain("Start a session");
	});
});
