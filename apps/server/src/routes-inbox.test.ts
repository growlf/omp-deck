/**
 * Tier-1 route tests for routes-inbox.ts — the deck_inbox `created` event
 * emission. The dispatch is fire-and-forget (`void dispatchEvent`), so the
 * fire-call assertion is waited on via polling (same idiom as
 * routes-tasks.test.ts). Same tmpdir-DB + runner-spy scaffolding.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { RoutinesRunner } from "./routines-runner.ts";
import { closeDb, openDb } from "./db/index.ts";
import { createV1Routine } from "./db/routines.ts";
import { buildInboxRouter } from "./routes-inbox.ts";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-inbox-routes-"));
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
	return new Hono().route("/", buildInboxRouter(runner));
}

async function postJson(app: Hono, url: string, body: unknown) {
	return await app.request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

const ROUTINE_YAML = `name: on-inbox
trigger:
  - event:
      source: deck_inbox
      type: created
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

function seedInboxRoutine() {
	return createV1Routine({
		name: "on-inbox",
		specYaml: ROUTINE_YAML,
		spec: parseYaml(ROUTINE_YAML) as RoutineSpec,
	});
}

describe("POST /inbox — deck_inbox created event", () => {
	test("valid item → 201 + one `created` fire with source/type/payload", async () => {
		const { runner, fires } = makeRunnerSpy();
		const app = buildApp(runner);
		seedInboxRoutine();

		const res = await postJson(app, "/inbox", { kind: "idea", title: "wire capture" });
		expect(res.status).toBe(201);
		const body = (await res.json()) as { id: string; kind: string; title: string };
		expect(body.kind).toBe("idea");
		expect(body.title).toBe("wire capture");

		// dispatchEvent runs synchronously until the first await (filter-less
		// match has no await), so the fire is already recorded by the time the
		// route returns — no polling, no timers.
		expect(fires).toHaveLength(1);
		expect(fires[0]!.trigger).toBe("event");
		const payload = fires[0]!.payload as Record<string, unknown>;
		expect(payload.source).toBe("deck_inbox");
		expect(payload.type).toBe("created");
		expect(payload.inbox_id).toBe(body.id);
		expect(payload.kind).toBe("idea");
		expect(payload.title).toBe("wire capture");
	});

	test("invalid kind → 400 + no event fired", async () => {
		const { runner, fires } = makeRunnerSpy();
		const app = buildApp(runner);
		seedInboxRoutine();

		const res = await postJson(app, "/inbox", { kind: "not-a-kind", title: "bad" });
		expect(res.status).toBe(400);
		expect(fires).toHaveLength(0);
	});

	test("missing title → 400 + no event fired", async () => {
		const { runner, fires } = makeRunnerSpy();
		const app = buildApp(runner);
		seedInboxRoutine();

		const res = await postJson(app, "/inbox", { kind: "idea" });
		expect(res.status).toBe(400);
		expect(fires).toHaveLength(0);
	});

	test("missing kind → 400 + no event fired", async () => {
		const { runner, fires } = makeRunnerSpy();
		const app = buildApp(runner);
		seedInboxRoutine();

		const res = await postJson(app, "/inbox", { title: "no kind" });
		expect(res.status).toBe(400);
		expect(fires).toHaveLength(0);
	});
});
