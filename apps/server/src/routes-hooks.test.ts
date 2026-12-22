/**
 * Tier-1 route tests for routes-hooks.ts — webhook receiver.
 *
 * Same idiom as routes-routines.test.ts: a tmpdir database via openDb, and a
 * runner spy (fire recording) instead of a real RoutinesRunner.
 *
 * Note: the x-routine-signature header carries the plaintext secret; the
 * server hashes it with sha256 before comparing (see hashSecretForStorage).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { Routine } from "@omp-deck/protocol";

import { closeDb, openDb } from "./db/index.ts";
import { createV1Routine, listRuns } from "./db/routines.ts";
import { upsertWebhookSecret } from "./db/routine-step-runs.ts";
import { buildHooksRouter, hashSecretForStorage } from "./routes-hooks.ts";
import type { RoutinesRunner } from "./routines-runner.ts";

const WEBHOOK_YAML = `name: hook-runner
trigger:
  - webhook:
      path: /hooks/hook-runner-test
      secret_env: TEST_SECRET
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

const PLAINTEXT_SECRET = "test-webhook-secret-abc123";
const SIG_HEADER = "x-routine-signature";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-hooks-routes-"));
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

interface HookCalls {
	fire: Array<{ id: string; trigger: string; payload: unknown }>;
}

function makeRunnerSpy(): { runner: RoutinesRunner; calls: HookCalls } {
	const calls: HookCalls = { fire: [] };
	const runner = {
		fire: async (id: string, trigger: string, payload: unknown) => {
			calls.fire.push({ id, trigger, payload });
		},
		schedule: () => {},
		unschedule: () => {},
		start: () => {},
		dispose: () => {},
	} as unknown as RoutinesRunner;
	return { runner, calls };
}

function buildApp(runner: RoutinesRunner): Hono {
	const app = new Hono();
	app.route("/", buildHooksRouter(runner));
	return app;
}

function makeRoutine(): Routine {
	const routine = createV1Routine({
		name: "hook-runner",
		description: "test routine",
		specYaml: WEBHOOK_YAML,
		spec: {
			name: "hook-runner",
			trigger: [{ webhook: { path: "/hooks/hook-runner-test", secret_env: "TEST_SECRET" } }],
			steps: [{ type: "wait", id: "w", duration_secs: 1 }],
		},
		enabled: true,
	});
	const ok = upsertWebhookSecret({
		routineId: routine.id,
		path: "/hooks/hook-runner-test",
		secretHash: hashSecretForStorage(PLAINTEXT_SECRET),
	});
	expect(ok).toBe(true);
	return routine;
}

describe("/hooks/*", () => {
	test("valid signature → 202, fire called with webhook trigger + JSON payload", async () => {
		const routine = makeRoutine();
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await app.request("http://localhost/hooks/hook-runner-test", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[SIG_HEADER]: PLAINTEXT_SECRET,
			},
			body: JSON.stringify({ event: "created", task: "T-42" }),
		});

		expect(res.status).toBe(202);
		const body = (await res.json()) as { ok: boolean; accepted: boolean };
		expect(body).toEqual({ ok: true, accepted: true });

		expect(calls.fire.length).toBe(1);
		expect(calls.fire[0]!.id).toBe(routine.id);
		expect(calls.fire[0]!.trigger).toBe("webhook");
		expect(calls.fire[0]!.payload).toEqual({ event: "created", task: "T-42" });
	});

	test("invalid signature → 401, no fire, aborted run recorded", async () => {
		const routine = makeRoutine();
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await app.request("http://localhost/hooks/hook-runner-test", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[SIG_HEADER]: "wrong-signature",
			},
			body: JSON.stringify({ event: "created" }),
		});

		expect(res.status).toBe(401);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("signature invalid");

		expect(calls.fire.length).toBe(0);
		const runs = listRuns(routine.id, 20);
		expect(runs.length).toBe(1);
		expect(runs[0]!.abortReason).toBe("signature_invalid");
		expect(runs[0]!.trigger).toBe("webhook");
	});

	test("missing signature header → 401, no fire, aborted run recorded", async () => {
		const routine = makeRoutine();
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await app.request("http://localhost/hooks/hook-runner-test", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ event: "created" }),
		});

		expect(res.status).toBe(401);
		expect(calls.fire.length).toBe(0);
		const runs = listRuns(routine.id, 20);
		expect(runs.length).toBe(1);
		expect(runs[0]!.abortReason).toBe("signature_invalid");
	});

	test("unregistered path → 404, no fire", async () => {
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await app.request("http://localhost/hooks/unknown-hook", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[SIG_HEADER]: PLAINTEXT_SECRET,
			},
			body: JSON.stringify({ event: "created" }),
		});

		expect(res.status).toBe(404);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("hook not registered");
		expect(calls.fire.length).toBe(0);
	});

	test("non-JSON body → 202, payload is { body: text }", async () => {
		const routine = makeRoutine();
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await app.request("http://localhost/hooks/hook-runner-test", {
			method: "POST",
			headers: {
				"content-type": "text/plain",
				[SIG_HEADER]: PLAINTEXT_SECRET,
			},
			body: "plain-text-body",
		});

		expect(res.status).toBe(202);
		expect(calls.fire.length).toBe(1);
		expect(calls.fire[0]!.id).toBe(routine.id);
		expect(calls.fire[0]!.payload).toEqual({ body: "plain-text-body" });
	});

	test("JSON body that parses to a scalar → wrapped as { body: <value> }", async () => {
		const routine = makeRoutine();
		const { runner, calls } = makeRunnerSpy();
		const app = buildApp(runner);

		const res = await app.request("http://localhost/hooks/hook-runner-test", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[SIG_HEADER]: PLAINTEXT_SECRET,
			},
			body: JSON.stringify(42),
		});

		expect(res.status).toBe(202);
		expect(calls.fire.length).toBe(1);
		expect(calls.fire[0]!.payload).toEqual({ body: 42 });
	});
});
