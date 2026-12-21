import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";

import { closeDb, getDb, openDb } from "../db/index.ts";
import { createV1Routine } from "../db/routines.ts";
import { dispatchEvent } from "./events.ts";
import { notificationService } from "../notifications/index.ts";
import type { NotificationEnvelope } from "../notifications/index.ts";

let dbDir: string | null = null;
const capturedNotifications: NotificationEnvelope[] = [];

afterEach(() => {
	notificationService.unregister("test-events");
	capturedNotifications.length = 0;
	closeDb();
	if (dbDir) {
		try {
			fs.rmSync(dbDir, { recursive: true, force: true });
		} catch {
			// Leaking a temp dir is better than making an unrelated test fail.
		}
		dbDir = null;
	}
});

function bootDb(): void {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-events-"));
	openDb({ path: path.join(dbDir, "deck.db") });
}

function makeRoutine(name: string, specYaml: string, enabled = true) {
	const spec = parseYaml(specYaml) as RoutineSpec;
	return createV1Routine({ name, specYaml, spec, enabled });
}

interface FireCall {
	routineId: string;
	trigger: string;
	payload: Record<string, unknown>;
	depth?: number;
}

function makeRunner() {
	const fires: FireCall[] = [];
	const runner = {
		fire: async (
			routineId: string,
			trigger: "event",
			payload: Record<string, unknown>,
			options?: { depth?: number },
		) => {
			fires.push({ routineId, trigger, payload, depth: options?.depth });
		},
	};
	return { fires, runner };
}

function captureNotifications(): void {
	capturedNotifications.length = 0;
	notificationService.register({
		id: "test-events",
		deliver: (env: NotificationEnvelope) => {
			capturedNotifications.push(env);
		},
	});
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (predicate()) return;
		await new Promise((r) => setTimeout(r, 20));
	}
	if (!predicate()) throw new Error("timed out waiting for condition");
}

const EVT = { source: "deck_task" as const, type: "created", task_id: "t1", title: "hello" };

describe("dispatchEvent", () => {
	test("fires matched routines once each, emits one info/sound=false notification", async () => {
		bootDb();
		captureNotifications();
		makeRoutine("match-a", `name: match-a\ntrigger:\n  - event:\n      source: deck_task\n      type: created\nsteps: []`);
		makeRoutine("match-b", `name: match-b\ntrigger:\n  - event:\n      source: deck_task\nsteps: []`);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await waitFor(() => fires.length === 2);
		expect(new Set(fires.map((f) => f.payload.task_id))).toEqual(new Set(["t1"]));
		expect(new Set(fires.map((f) => f.depth))).toEqual(new Set([1]));
		await waitFor(() => capturedNotifications.length === 1);
		const env = capturedNotifications[0];
		expect(env?.level).toBe("info");
		expect(env?.sound).toBe(false);
		expect(env?.title).toContain("deck_task");
		expect(env?.body).toContain("match-a");
		expect(env?.body).toContain("match-b");
	});

	test("does not fire on source mismatch", async () => {
		bootDb();
		captureNotifications();
		makeRoutine("other-source", `name: other-source\ntrigger:\n  - event:\n      source: deck_inbox\nsteps: []`);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await new Promise((r) => setTimeout(r, 150));
		expect(fires).toHaveLength(0);
		expect(capturedNotifications).toHaveLength(0);
	});

	test("does not fire when a typed trigger's type differs", async () => {
		bootDb();
		captureNotifications();
		makeRoutine("type-mismatch", `name: type-mismatch\ntrigger:\n  - event:\n      source: deck_task\n      type: moved\nsteps: []`);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await new Promise((r) => setTimeout(r, 150));
		expect(fires).toHaveLength(0);
		expect(capturedNotifications).toHaveLength(0);
	});

	test("filter truthy fires, filter falsy skips", async () => {
		bootDb();
		captureNotifications();
		const routineMatch = makeRoutine(
			"filter-match",
			`name: filter-match\ntrigger:\n  - event:\n      source: deck_task\n      filter: "trigger.title === 'hello'"\nsteps: []`,
		);
		makeRoutine(
			"filter-miss",
			`name: filter-miss\ntrigger:\n  - event:\n      source: deck_task\n      filter: "trigger.title === 'goodbye'"\nsteps: []`,
		);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await waitFor(() => fires.length === 1);
		expect(fires[0]?.routineId).toBe(routineMatch.id);
	});

	test("one match per routine even when multiple triggers match", async () => {
		bootDb();
		captureNotifications();
		makeRoutine(
			"double-trigger",
			`name: double-trigger\ntrigger:\n  - event:\n      source: deck_task\n  - event:\n      source: deck_task\n      type: created\nsteps: []`,
		);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await waitFor(() => fires.length === 1);
	});

	test("depth guard drops dispatch at max depth", async () => {
		bootDb();
		captureNotifications();
		makeRoutine("depth-guard", `name: depth-guard\ntrigger:\n  - event:\n      source: deck_task\nsteps: []`);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner, { depth: 10 });

		await new Promise((r) => setTimeout(r, 150));
		expect(fires).toHaveLength(0);
		expect(capturedNotifications).toHaveLength(0);
	});

	test("routines with malformed specYaml are skipped without throwing", async () => {
		bootDb();
		captureNotifications();
		const routine = makeRoutine(
			"broken",
			`name: broken\ntrigger:\n  - event:\n      source: deck_task\nsteps: []`,
		);
		getDb()
			.prepare("UPDATE routines SET spec_yaml = ? WHERE id = ?")
			.run("name: broken\ntrigger: [this is not valid yaml", routine.id);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await new Promise((r) => setTimeout(r, 150));
		expect(fires).toHaveLength(0);
		expect(capturedNotifications).toHaveLength(0);
	});

	test("event trigger fires even when the routine is disabled (events are not cron-gated)", async () => {
		bootDb();
		captureNotifications();
		makeRoutine(
			"disabled-but-matches",
			`name: disabled-but-matches\ntrigger:\n  - event:\n      source: deck_task\nsteps: []`,
			false,
		);
		const { fires, runner } = makeRunner();

		await dispatchEvent(EVT, runner);

		await waitFor(() => fires.length === 1);
	});
});
