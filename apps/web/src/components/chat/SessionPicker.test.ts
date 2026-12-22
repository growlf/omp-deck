/**
 * SessionPicker persisted-row tests.
 *
 * Pattern: mock @/lib/store with a mutable-state useStore, render the real
 * component with renderToString, and seed state per test, so seeded sessions /
 * activeId actually reach the component — renderToString over the real zustand
 * store would freeze state at module-init time via getServerSnapshot.
 * (Sidebar.test.ts exercises SessionRow directly and needs no store mock;
 * useWorkspaces.test.ts mocks settings-api, not the store — this test's
 * store-mock pattern is its own.)
 *
 * Click routing is NOT directly testable here: this repo's bun test has no
 * DOM (no jsdom/happy-dom/testing-library in the tree) and renderToString
 * drops onClick handlers. The affordances are asserted at render level; the
 * click route itself (row click → watch/take-over handler, stopPropagation on
 * the affordance spans, busy early-return) is covered at code-read level in
 * SessionPicker.tsx.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { SessionSummary } from "@omp-deck/protocol";

// ── Mutable mock state (module-scope, replaced per test) ─────────────────────

const state = {
	activeId: null as string | null,
	sessions: [] as SessionSummary[],
	sessionsById: {} as Record<string, { sessionId: string; cwd: string }>,
	workspaces: [] as Array<{ cwd: string; label?: string }>,
	defaultCwd: "",
	worktrees: [] as Array<{ path: string; branch?: string }>,
	worktreeRoot: null as string | null,
	lastCreateWarning: null as string | null,
	createSession: async (_args: {
		cwd: string;
		resumeFromPath?: string;
		external?: boolean;
	}): Promise<string> => "sess-new",
	takeOverSession: async (_args: {
		cwd: string;
		resumeFromPath?: string;
	}): Promise<string> => "sess-new",
	selectSession: (_id: string) => {},
	refreshSessions: async () => {},
	refreshWorktrees: async () => {},
};

mock.module("@/lib/store", () => ({
	useStore: (selector: (s: typeof state) => unknown) => selector(state),
	selectActiveSession: (s: typeof state) =>
		s.activeId ? s.sessionsById[s.activeId] : undefined,
}));

// Dynamic import is required (not a static one): static imports hoist above
// mock.module, so the component would load the REAL store. The mock must be
// registered first so the module under test picks it up — see
// useWorkspaces.test.ts. The module path is static and known at author time.
const { SessionPicker } = await import("./SessionPicker");

function persistedSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		id: "sess-1",
		path: "/tmp/persisted-1.jsonl",
		cwd: "/tmp/work",
		title: "Persisted Session",
		createdAt: "2026-12-20T10:00:00.000Z",
		updatedAt: "2026-12-20T10:05:00.000Z",
		messageCount: 12,
		...overrides,
	};
}

function render(): string {
	return renderToString(React.createElement(SessionPicker));
}

beforeEach(() => {
	state.activeId = null;
	state.sessions = [];
	state.sessionsById = {};
	state.workspaces = [];
	state.defaultCwd = "";
	state.worktrees = [];
	state.worktreeRoot = null;
	state.lastCreateWarning = null;
});

describe("SessionPicker — persisted rows", () => {
	test("external persisted row renders Eye watch affordance + READ-ONLY badge, no take-over affordance", () => {
		state.sessions = [
			persistedSession({ id: "ext-1", external: true, title: "External Live" }),
		];
		const html = render();
		expect(html).toContain("External Live");
		expect(html).toContain('aria-label="Watch session — External Live"');
		expect(html).toContain("READ-ONLY");
		expect(html).not.toContain('aria-label="Take over session —');
	});

	test("non-external persisted row renders take-over affordance, no watch affordance, no READ-ONLY badge", () => {
		state.sessions = [
			persistedSession({ id: "deck-1", external: false, title: "Deck Live" }),
		];
		const html = render();
		expect(html).toContain("Deck Live");
		expect(html).toContain('aria-label="Take over session — Deck Live"');
		expect(html).not.toContain('aria-label="Watch session —');
		expect(html).not.toContain("READ-ONLY");
	});
});

describe("SessionPicker — active-session gate", () => {
	test("renders the picker when there is no active session", () => {
		const html = render();
		expect(html).toContain("Start a session");
	});

	test("returns null when an active session exists", () => {
		state.activeId = "live-1";
		state.sessionsById = {
			"live-1": { sessionId: "live-1", cwd: "/tmp/work" },
		};
		expect(render()).toBe("");
	});
});
