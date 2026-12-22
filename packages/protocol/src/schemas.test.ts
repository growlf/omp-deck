/**
 * Companion tests for the per-step / per-trigger JSON Schemas (Tier 2).
 *
 * The root routine-spec validator (validate.test.ts) already covers the
 * daemon-level daily-briefing + inbox-triager fixtures and a few malformed
 * top-level cases. This file covers the per-step and per-trigger schema
 * surface that no other test exercises: each step type's minimal valid +
 * minimal invalid shape, each trigger type's minimal valid + invalid shape,
 * and a KNOWN_TOOLS smoke check.
 *
 * Fixtures are inline-as-objects (same shape rationale as validate.test.ts).
 */

import { describe, expect, test } from "bun:test";

import { KNOWN_TOOLS } from "./index.ts";
import { validateRoutineSpec } from "./validate.ts";
import type { RoutineSpec } from "./index.ts";

const baseSpec: RoutineSpec = {
	name: "schema-test",
	trigger: [{ cron: "0 7 * * *" }],
	steps: [{ id: "s1", type: "transform", body: "return 1;" }],
};

function withStep(step: Record<string, unknown>): RoutineSpec {
	return { ...baseSpec, steps: [step] } as unknown as RoutineSpec;
}

function withTrigger(trigger: Record<string, unknown>): RoutineSpec {
	return { ...baseSpec, trigger: [trigger] } as unknown as RoutineSpec;
}

describe("per-step schemas — minimal valid step validates", () => {
	const validSteps = [
		["agent", { id: "s1", type: "agent", prompt: "summarize" }],
		["write", { id: "s1", type: "write", path: "f.txt", content: "body" }],
		["http", { id: "s1", type: "http", method: "GET", url: "http://localhost:8788/api/tasks" }],
		["deck", { id: "s1", type: "deck", action: "list_tasks" }],
		["mcp", { id: "s1", type: "mcp", server: "tools", tool: "search" }],
		["run", { id: "s1", type: "run", command: "echo hi" }],
		["set_state", { id: "s1", type: "set_state", state: { key: "value" } }],
		["transform", { id: "s1", type: "transform", body: "return 1;" }],
		["wait", { id: "s1", type: "wait", duration_secs: 0.5 }],
	] as const;

	for (const [type, step] of validSteps) {
		test(`${type} step is valid`, () => {
			const result = validateRoutineSpec(withStep(step));
			expect(result.valid).toBe(true);
		});
	}
});

describe("per-step schemas — minimal invalid step fails with a location", () => {
	const invalidSteps: Array<[string, Record<string, unknown>, string]> = [
		["agent", { id: "s1", type: "agent" }, "prompt"],
		["write", { id: "s1", type: "write", path: "f.txt" }, "content"],
		["http", { id: "s1", type: "http", method: "GET" }, "url"],
		["deck", { id: "s1", type: "deck", action: "bogus_action" }, "action"],
		["mcp", { id: "s1", type: "mcp", server: "tools" }, "tool"],
		["run", { id: "s1", type: "run" }, "command"],
		["set_state", { id: "s1", type: "set_state", state: {} }, "state"],
		["transform", { id: "s1", type: "transform" }, "body"],
		["wait", { id: "s1", type: "wait" }, "duration_secs"],
	];

	for (const [type, step, missing] of invalidSteps) {
		test(`${type} step missing/extra field fails`, () => {
			const result = validateRoutineSpec(withStep(step));
			expect(result.valid).toBe(false);
			const paths = (result.errors ?? []).map((e) => e.path);
			// Every failure must point at a steps/0 path; the offending field
			// name appears either in the message or the path.
			expect(paths.some((p) => p.startsWith("/steps/0"))).toBe(true);
		});
	}
});

describe("per-trigger schemas — minimal valid trigger validates", () => {
	const validTriggers = [
		["cron", { cron: "0 7 * * *" }],
		["event", { event: { source: "deck_inbox" } }],
		["manual", { manual: {} }],
		["webhook", { webhook: { path: "/hooks/daily-briefing-manual", secret_env: "BRIEFING_SECRET" } }],
	] as const;

	for (const [type, trigger] of validTriggers) {
		test(`${type} trigger is valid`, () => {
			const result = validateRoutineSpec(withTrigger(trigger));
			expect(result.valid).toBe(true);
		});
	}
});

describe("per-trigger schemas — invalid trigger fails with a location", () => {
	test("cron with empty string fails", () => {
		const result = validateRoutineSpec(withTrigger({ cron: "" }));
		expect(result.valid).toBe(false);
		expect((result.errors ?? []).some((e) => e.path.startsWith("/trigger/0"))).toBe(true);
	});

	test("event without source fails", () => {
		const result = validateRoutineSpec(withTrigger({ event: {} }));
		expect(result.valid).toBe(false);
		expect((result.errors ?? []).some((e) => e.path.startsWith("/trigger/0"))).toBe(true);
	});

	test("webhook missing secret_env fails", () => {
		const result = validateRoutineSpec(
			withTrigger({ webhook: { path: "/hooks/daily-briefing-manual" } }),
		);
		expect(result.valid).toBe(false);
		expect((result.errors ?? []).some((e) => e.path.startsWith("/trigger/0"))).toBe(true);
	});

	test("webhook with wrong path pattern fails", () => {
		const result = validateRoutineSpec(
			withTrigger({ webhook: { path: "/hooks/Uppercase", secret_env: "X" } }),
		);
		expect(result.valid).toBe(false);
	});
});

describe("KNOWN_TOOLS", () => {
	test("is non-empty and unique", () => {
		expect(KNOWN_TOOLS.length).toBeGreaterThan(5);
		expect(new Set(KNOWN_TOOLS).size).toBe(KNOWN_TOOLS.length);
	});

	test("contains the core tools", () => {
		expect(KNOWN_TOOLS).toContain("read");
		expect(KNOWN_TOOLS).toContain("bash");
		expect(KNOWN_TOOLS).toContain("task");
	});
});
