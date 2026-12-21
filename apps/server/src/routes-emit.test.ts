import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";

import { closeDb, openDb } from "./db/index.ts";
import { createV1Routine, listRuns } from "./db/routines.ts";
import type { Routine } from "@omp-deck/protocol";
import { buildInboxRouter } from "./routes-inbox.ts";
import { buildTasksRouter } from "./routes-tasks.ts";
import { RoutinesRunner } from "./routines-runner.ts";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-emit-"));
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

function waitFor(pred: () => boolean, timeoutMs = 3000): Promise<void> {
	return new Promise((resolve, reject) => {
		const start = Date.now();
		const timer = setInterval(() => {
			if (pred()) {
				clearInterval(timer);
				resolve();
			} else if (Date.now() - start > timeoutMs) {
				clearInterval(timer);
				reject(new Error("waitFor timed out"));
			}
		}, 20);
	});
}

function makeRoutine(name: string, specYaml: string): Routine {
	const spec = parseYaml(specYaml) as RoutineSpec;
	return createV1Routine({ name, specYaml, spec, enabled: true });
}

function buildApp(runner: RoutinesRunner): Hono {
	const app = new Hono();
	app.route("/", buildTasksRouter(runner));
	app.route("/", buildInboxRouter(runner));
	return app;
}

function post(app: Hono, url: string, body: unknown) {
	return app.request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

describe("routes emit events for matched routines", () => {
	test("POST /inbox fires deck_inbox event for a matching routine", async () => {
		const specYaml = `name: inbox-listener
trigger:
  - event:
      source: deck_inbox
      type: created
steps:
  - { type: wait, id: w, duration_secs: 0 }
`;
		const routine = makeRoutine("inbox-listener", specYaml);
		const runner = new RoutinesRunner();
		const app = buildApp(runner);

		const res = await post(app, "/inbox", { kind: "idea", title: "hello world" });
		expect(res.status).toBe(201);
		const body = (await res.json()) as { id?: string };
		expect(body.id).toBeDefined();

		await waitFor(() => listRunsFor(routine).length === 1);
		runner.dispose();
	});

	test("POST /tasks fires deck_task event for a matching routine", async () => {
		const specYaml = `name: task-listener
trigger:
  - event:
      source: deck_task
      type: created
steps:
  - { type: wait, id: w, duration_secs: 0 }
`;
		const routine = makeRoutine("task-listener", specYaml);
		const runner = new RoutinesRunner();
		const app = buildApp(runner);

		const res = await post(app, "/tasks", { title: "buy milk" });
		expect(res.status).toBe(201);

		await waitFor(() => listRunsFor(routine).length === 1);
		runner.dispose();
	});

	test("POST /inbox does not fire for a routine whose trigger does not match", async () => {
		const specYaml = `name: task-only
trigger:
  - event:
      source: deck_task
      type: created
steps:
  - { type: wait, id: w, duration_secs: 0 }
`;
		const routine = makeRoutine("task-only", specYaml);
		const runner = new RoutinesRunner();
		const app = buildApp(runner);

		const res = await post(app, "/inbox", { kind: "idea", title: "unrelated" });
		expect(res.status).toBe(201);

		await new Promise((r) => setTimeout(r, 200));
		expect(listRunsFor(routine)).toHaveLength(0);
		runner.dispose();
	});
});

// The event is fire-and-forget; the route returns before the pipeline starts.
// poll the runs table once the event is dispatched.
function listRunsFor(routine: Routine) {
	return listRuns(routine.id, 10);
}
