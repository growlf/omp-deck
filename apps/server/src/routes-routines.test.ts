/**
 * Tier-1 route tests for routes-routines.ts — all 12 routes.
 *
 * Uses a runner spy (fire/schedule/unschedule recording) instead of a real
 * RoutinesRunner so the fire/schedule side-effects are asserted without
 * touching the cron scheduler. The DB is a real tmpdir database (same
 * idiom as routes-emit.test.ts).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";

import type { Routine, RoutineRun, RoutineSpec } from "@omp-deck/protocol";

import { closeDb, openDb } from "./db/index.ts";
import { createV1Routine, listRoutines, startRun } from "./db/routines.ts";
import { getWebhookSecretByPath } from "./db/routine-step-runs.ts";
import { hashSecretForStorage } from "./routes-hooks.ts";
import type { RoutinesRunner } from "./routines-runner.ts";
import { buildRoutinesRouter } from "./routes-routines.ts";

const EVENT_YAML = `name: inbox-listener
trigger:
  - event:
      source: deck_inbox
      type: created
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

const WEBHOOK_YAML = `name: hook-runner
trigger:
  - webhook:
      path: /hooks/hook-runner-test
      secret_env: TEST_SECRET
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

const CRON_YAML = `name: cron-runner
trigger:
  - cron: "0 9 * * *"
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-routines-routes-"));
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

interface RunnerCalls {
	schedule: Routine[];
	unschedule: string[];
	fire: Array<{ id: string; trigger: string; payload: unknown }>;
}

function makeRunnerSpy(): { runner: RoutinesRunner; calls: RunnerCalls } {
	const calls: RunnerCalls = { schedule: [], unschedule: [], fire: [] };
	const runner = {
		schedule: (r: Routine) => {
			calls.schedule.push(r);
		},
		unschedule: (id: string) => {
			calls.unschedule.push(id);
		},
		fire: async (id: string, trigger: string, payload?: unknown) => {
			calls.fire.push({ id, trigger, payload });
		},
		dispose: () => {},
		start: () => {},
	} as unknown as RoutinesRunner;
	return { runner, calls };
}

function buildApp(runner: RoutinesRunner): Hono {
	const app = new Hono();
	app.route("/", buildRoutinesRouter(runner));
	return app;
}

function post(app: Hono, url: string, body: unknown, headers: Record<string, string> = {}) {
	return app.request(url, {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

function patch(app: Hono, url: string, body: unknown) {
	return app.request(url, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

describe("GET /routines", () => {
	test("returns an empty list when no routines exist", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routines");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { routines: Routine[] };
		expect(body.routines).toEqual([]);
	});

	test("lists created routines", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		await post(app, "/routines", {
			name: "legacy",
			cron: "*/10 * * * *",
			actionKind: "bash",
			actionBody: "echo hi",
		});
		const res = await app.request("/routines");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { routines: Routine[] };
		expect(body.routines).toHaveLength(1);
		expect(body.routines[0]!.name).toBe("legacy");
	});
});

describe("POST /routines", () => {
	test("V1 via specYaml → 201 with V1 routine", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const res = await post(app, "/routines", { specYaml: EVENT_YAML, name: "inbox-listener" });
		expect(res.status).toBe(201);
		const body = (await res.json()) as Routine;
		expect(body.specVersion).toBe(1);
		expect(body.enabled).toBe(true);
		expect(body.specYaml).toBe(EVENT_YAML);
		expect(calls.schedule).toHaveLength(1);
		expect(calls.schedule[0]!.id).toBe(body.id);
	});

	test("invalid specYaml → 400 with details", async () => {
		const { runner } = makeRunnerSpy();
		const res = await post(buildApp(runner), "/routines", {
			specYaml: 'name: bad\ntrigger:\n  - cron: ""\nsteps:\n  - { type: wait, id: w, duration_secs: 1 }\n',
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string; details?: Array<{ path: string; message: string }> };
		expect(body.error).toBe("invalid spec");
		expect(Array.isArray(body.details)).toBe(true);
		expect(body.details!.length).toBeGreaterThan(0);
	});

	test("unparseable specYaml → 400", async () => {
		const { runner } = makeRunnerSpy();
		const res = await post(buildApp(runner), "/routines", { specYaml: "name: [unclosed" });
		expect(res.status).toBe(400);
	});

	test("V0 legacy confirm shape → 201 with V0 routine", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const res = await post(app, "/routines", {
			name: "legacy",
			cron: "*/10 * * * *",
			actionKind: "bash",
			actionBody: "echo hi",
		});
		expect(res.status).toBe(201);
		const body = (await res.json()) as Routine;
		expect(body.specVersion).toBe(0);
		expect(body.actionKind).toBe("bash");
		expect(body.actionBody).toBe("echo hi");
		expect(calls.schedule).toHaveLength(1);
	});

	test("V0 missing required fields → 400", async () => {
		const { runner } = makeRunnerSpy();
		const res = await post(buildApp(runner), "/routines", { name: "incomplete" });
		expect(res.status).toBe(400);
	});

	test("invalid JSON body → 400", async () => {
		const { runner } = makeRunnerSpy();
		const res = await post(buildApp(runner), "/routines", "not-json");
		expect(res.status).toBe(400);
	});

	test("V1 self-matching event trigger → 400 event-trigger cycle", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const res = await post(app, "/routines", {
			specYaml: `name: loop-a
trigger:
  - event:
      source: routine_finished
steps:
  - { type: wait, id: w, duration_secs: 1 }
`,
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string; cycle?: string };
		expect(body.error).toBe("event-trigger cycle");
		expect(body.cycle).toContain("loop-a");
	});
});

describe("GET /routines/:id", () => {
	test("returns the routine when it exists", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;
		const res = await app.request(`/routines/${created.id}`);
		expect(res.status).toBe(200);
		const body = (await res.json()) as Routine;
		expect(body.id).toBe(created.id);
		expect(body.name).toBe("legacy");
	});

	test("unknown id → 404", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routines/r_nonexistent");
		expect(res.status).toBe(404);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("not found");
	});
});

describe("PATCH /routines/:id", () => {
	test("V0: patches name", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const res = await patch(app, `/routines/${created.id}`, { name: "renamed" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as Routine;
		expect(body.name).toBe("renamed");
		expect(calls.schedule).toHaveLength(2); // create + patch
	});

	test("V0: unknown id → 404", async () => {
		const { runner } = makeRunnerSpy();
		const res = await patch(buildApp(runner), "/routines/r_nonexistent", { name: "x" });
		expect(res.status).toBe(404);
	});

	test("V0: invalid JSON body → 400", async () => {
		const { runner } = makeRunnerSpy();
		const res = await patch(buildApp(runner), "/routines/r_any", "not-json");
		expect(res.status).toBe(400);
	});

	test("V1: name/enabled-only patch → 200, spec preserved", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (await post(app, "/routines", { specYaml: EVENT_YAML })).json()) as Routine;

		const res = await patch(app, `/routines/${created.id}`, { name: "renamed-v1" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as Routine;
		expect(body.name).toBe("renamed-v1");
		expect(body.specYaml).toBe(EVENT_YAML);
		expect(body.specVersion).toBe(1);
		expect(calls.schedule).toHaveLength(2);
	});

	test("V1: patch with valid specYaml → 200", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (await post(app, "/routines", { specYaml: EVENT_YAML })).json()) as Routine;

		const res = await patch(app, `/routines/${created.id}`, { specYaml: CRON_YAML });
		expect(res.status).toBe(200);
		const body = (await res.json()) as Routine;
		expect(body.specYaml).toBe(CRON_YAML);
		expect(body.cron).toBe("0 9 * * *");
	});

	test("V1: invalid specYaml → 400 with details", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (await post(app, "/routines", { specYaml: EVENT_YAML })).json()) as Routine;

		const res = await patch(app, `/routines/${created.id}`, {
			specYaml: 'name: bad\ntrigger:\n  - cron: ""\nsteps:\n  - { type: wait, id: w, duration_secs: 1 }\n',
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("invalid spec");
	});

	test("V1 update with self-matching event trigger → 400 event-trigger cycle", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (await post(app, "/routines", { specYaml: EVENT_YAML })).json()) as Routine;

		const res = await patch(app, `/routines/${created.id}`, {
			specYaml: `name: ${created.name}
trigger:
  - event:
      source: routine_finished
steps:
  - { type: wait, id: w, duration_secs: 1 }
`,
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string; cycle?: string };
		expect(body.error).toBe("event-trigger cycle");
		expect(body.cycle).toContain(created.name);
	});
});

describe("DELETE /routines/:id", () => {
	test("deletes an existing routine and unschedules it", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const res = await app.request(`/routines/${created.id}`, { method: "DELETE" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean };
		expect(body.ok).toBe(true);
		expect(calls.unschedule).toContain(created.id);
		expect(listRoutines().find((r) => r.id === created.id)).toBeUndefined();
	});

	test("unknown id → ok:false", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routines/r_nonexistent", { method: "DELETE" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean };
		expect(body.ok).toBe(false);
	});
});

describe("POST /routines/:id/run", () => {
	test("202 + fire recorded with manual trigger and parsed payload", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const res = await post(app, `/routines/${created.id}/run`, { foo: "bar" });
		expect(res.status).toBe(202);
		const body = (await res.json()) as { ok: boolean; queued: boolean };
		expect(body).toEqual({ ok: true, queued: true });
		expect(calls.fire).toHaveLength(1);
		expect(calls.fire[0]!.id).toBe(created.id);
		expect(calls.fire[0]!.trigger).toBe("manual");
		expect(calls.fire[0]!.payload).toEqual({ foo: "bar" });
	});

	test("empty body → 202 with empty payload", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const res = await app.request(`/routines/${created.id}/run`, { method: "POST" });
		expect(res.status).toBe(202);
		expect(calls.fire).toHaveLength(1);
		expect(calls.fire[0]!.payload).toEqual({});
	});

	test("unknown id → 404", async () => {
		const { runner, calls } = makeRunnerSpy();
		const res = await post(buildApp(runner), "/routines/r_nonexistent/run", { foo: "bar" });
		expect(res.status).toBe(404);
		expect(calls.fire).toHaveLength(0);
	});
});

describe("GET /routines/:id/runs", () => {
	test("returns the routine's runs", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;
		const run = startRun(created.id, "manual");

		const res = await app.request(`/routines/${created.id}/runs`);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { runs: RoutineRun[] };
		expect(body.runs).toHaveLength(1);
		expect(body.runs[0]!.id).toBe(run.id);
	});

	test("unknown routine → 200 with empty runs (route does not 404)", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routines/r_nonexistent/runs");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { runs: RoutineRun[] };
		expect(body.runs).toEqual([]);
	});
});

describe("GET /routines/:id/runs/:runId/steps", () => {
	test("returns step runs for an existing run", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const run = startRun(created.id, "manual");
		const res = await app.request(`/routines/${created.id}/runs/${run.id}/steps`);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { steps: unknown[] };
		expect(body.steps).toEqual([]);
	});

	test("unknown runId → 200 with empty steps (route does not 404)", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routines/r_missing/runs/run_missing/steps");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { steps: unknown[] };
		expect(body.steps).toEqual([]);
	});
});

describe("POST /routines/:id/webhook-secret/rotate", () => {
	test("V1 with webhook trigger → 200 with plaintext secret, stored hash matches", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", { specYaml: WEBHOOK_YAML })
		).json()) as Routine;
		expect(created.specVersion).toBe(1);

		const res = await post(app, `/routines/${created.id}/webhook-secret/rotate`, {});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean; secret: string; path: string };
		expect(body.ok).toBe(true);
		expect(body.path).toBe("/hooks/hook-runner-test");
		expect(typeof body.secret).toBe("string");
		expect(body.secret.length).toBeGreaterThan(20);

		const stored = getWebhookSecretByPath("/hooks/hook-runner-test");
		expect(stored).toBeDefined();
		expect(stored!.routine_id).toBe(created.id);
		expect(stored!.secret_hash).toBe(hashSecretForStorage(body.secret));
	});

	test("V0 routine → 404 (non-201)", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const res = await post(app, `/routines/${created.id}/webhook-secret/rotate`, {});
		expect(res.status).not.toBe(201);
		expect(res.status).toBe(404);
	});

	test("V1 without webhook trigger → 400", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", { specYaml: EVENT_YAML })
		).json()) as Routine;

		const res = await post(app, `/routines/${created.id}/webhook-secret/rotate`, {});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("routine has no webhook trigger");
	});

	test("webhook path already in use by another routine → 409", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		// Routine A claims the webhook path (registration happens via the POST route).
		const routineA = (await (
			await post(app, "/routines", { specYaml: WEBHOOK_YAML })
		).json()) as Routine;
		// Routine B is created directly (no registration attempt) but authored with the same path.
		const specB = parseYaml(WEBHOOK_YAML) as RoutineSpec;
		const routineB = createV1Routine({
			name: "hook-runner-b",
			specYaml: WEBHOOK_YAML,
			spec: specB,
			enabled: false,
		});

		const res = await post(app, `/routines/${routineB.id}/webhook-secret/rotate`, {});
		expect(res.status).toBe(409);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("webhook path already in use");
		expect(routineA.specVersion).toBe(1);
	});
});

describe("GET /routine-templates", () => {
	test("lists shipped templates (includes daily-briefing)", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routine-templates");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { templates: Array<{ slug: string; steps: number }> };
		const slugs = body.templates.map((t) => t.slug);
		expect(slugs).toContain("daily-briefing");
		const briefing = body.templates.find((t) => t.slug === "daily-briefing")!;
		expect(briefing.steps).toBeGreaterThan(0);
	});
});

describe("POST /routine-templates/:slug", () => {
	test("installs a shipped template → 201, disabled V1 routine", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);
		const res = await post(app, "/routine-templates/daily-briefing", {});
		expect(res.status).toBe(201);
		const body = (await res.json()) as Routine;
		expect(body.specVersion).toBe(1);
		expect(body.enabled).toBe(false);
		expect(body.name).toBe("daily-briefing");
		expect(calls.schedule).toHaveLength(1);
		expect(calls.schedule[0]!.id).toBe(body.id);
	});

	test("unknown slug → 404", async () => {
		const { runner, calls } = makeRunnerSpy();
		const res = await post(buildApp(runner), "/routine-templates/no-such-template", {});
		expect(res.status).toBe(404);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("template not found");
		expect(calls.schedule).toHaveLength(0);
	});
});

describe("GET /routines/:id/metrics", () => {
	test("returns zeroed metrics for a fresh routine", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const res = await app.request(`/routines/${created.id}/metrics`);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			total: number;
			successCount: number;
			successRate30d: number;
			p50DurationMs: number | null;
			p95DurationMs: number | null;
			mtdCostMicros: number;
			last30: Array<{ runId: string; status: string }>;
		};
		expect(body.total).toBe(0);
		expect(body.successCount).toBe(0);
		expect(body.successRate30d).toBe(0);
		expect(body.p50DurationMs).toBeNull();
		expect(body.p95DurationMs).toBeNull();
		expect(body.mtdCostMicros).toBe(0);
		expect(body.last30).toEqual([]);
	});

	test("counts a seeded run", async () => {
		const { runner } = makeRunnerSpy();
		const app = buildApp(runner);
		const created = (await (
			await post(app, "/routines", {
				name: "legacy",
				cron: "*/10 * * * *",
				actionKind: "bash",
				actionBody: "echo hi",
			})
		).json()) as Routine;

		const run = startRun(created.id, "manual");
		const res = await app.request(`/routines/${created.id}/metrics`);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { total: number; last30: Array<{ runId: string; status: string }> };
		expect(body.total).toBe(1);
		expect(body.last30).toHaveLength(1);
		expect(body.last30[0]!.runId).toBe(run.id);
		expect(body.last30[0]!.status).toBe("running");
	});

	test("unknown id → 404", async () => {
		const { runner } = makeRunnerSpy();
		const res = await buildApp(runner).request("/routines/r_nonexistent/metrics");
		expect(res.status).toBe(404);
	});
});
