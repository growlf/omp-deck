/**
 * Tier-1 route tests for routes-tasks.ts — the deck_task `created` / `moved`
 * event emission. The dispatch is fire-and-forget (`void dispatchEvent`),
 * so the fire-call assertion is waited on via polling. Same idiom as
 * routes-routines.test.ts (tmpdir DB + runner spy).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { RoutinesRunner } from "./routines-runner.ts";
import { closeDb, openDb } from "./db/index.ts";
import { createTask, listStates } from "./db/tasks.ts";
import { createV1Routine } from "./db/routines.ts";
import { buildTasksRouter } from "./routes-tasks.ts";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-tasks-routes-"));
	openDb({ path: path.join(dbDir, "deck.db") });
});

afterEach(() => {
	closeDb();
	if (dbDir) {
		try {
			fs.rmSync(dbDir, { recursive: true, force: true });
		} catch {}
		dbDir = null;
	}
});

interface FireRecord {
	id: string;
	trigger: string;
	payload: unknown;
}

function makeRunnerSpy(): { runner: RoutinesRunner; fires: FireRecord[] } {
	const fires: FireRecord[] = [];
	const runner = {
		fire: async (id: string, trigger: string, payload?: unknown) => {
			fires.push({ id, trigger, payload });
		},
		schedule() {},
		unschedule() {},
		dispose() {},
		start() {},
	} as unknown as RoutinesRunner;
	return { runner, fires };
}

function buildApp(runner: RoutinesRunner): Hono {
	return new Hono().route("/", buildTasksRouter(runner));
}

async function postJson(app: Hono, url: string, body: unknown) {
	return await app.request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

const ROUTINE_YAML = `name: on-move
trigger:
  - event:
      source: deck_task
      type: moved
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

function seedMoveRoutine() {
	return createV1Routine({
		name: "on-move",
		specYaml: ROUTINE_YAML,
		spec: parseYaml(ROUTINE_YAML) as RoutineSpec,
	});
}

describe("POST /tasks/:id/move — deck_task moved event", () => {
	test("cross-column move → 200 + one `moved` fire with from/to state ids", async () => {
		const { runner, fires } = makeRunnerSpy();
		const app = buildApp(runner);
		seedMoveRoutine();
		const backlog = listStates().find((s) => s.isDefault)!;
		const active = listStates().find((s) => s.name === "active")!;
		const task = createTask({ title: "move me", stateId: backlog.id });

		const res = await postJson(app, `/tasks/${task.id}/move`, { stateId: active.id, index: 0 });
		expect(res.status).toBe(200);

		// dispatchEvent runs synchronously until the first await (filter-less
		// match has no await), so the fire is already recorded by the time the
		// route returns — no polling, no timers.
		expect(fires).toHaveLength(1);
		const payload = fires[0]!.payload as Record<string, unknown>;
		expect(payload.source).toBe("deck_task");
		expect(payload.type).toBe("moved");
		expect(payload.task_id).toBe(task.id);
		expect(payload.from_state_id).toBe(backlog.id);
		expect(payload.to_state_id).toBe(active.id);
		expect(payload.title).toBe("move me");
	});

	test("same-column reorder → 200 + no event fired", async () => {
		const { runner, fires } = makeRunnerSpy();
		const app = buildApp(runner);
		seedMoveRoutine();
		const backlog = listStates().find((s) => s.isDefault)!;
		const task = createTask({ title: "reorder me", stateId: backlog.id });

		const res = await postJson(app, `/tasks/${task.id}/move`, { stateId: backlog.id, index: 0 });
		expect(res.status).toBe(200);

		expect(fires).toHaveLength(0);
	});

	test("unknown task → 404", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const active = listStates().find((s) => s.name === "active")!;

		const res = await postJson(app, "/tasks/t_nope/move", { stateId: active.id, index: 0 });
		expect(res.status).toBe(404);
	});

	test("invalid body → 400", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await postJson(app, "/tasks/t_whatever/move", { index: 0 });
		expect(res.status).toBe(400);
	});
});
