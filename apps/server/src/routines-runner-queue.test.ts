import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";

import { closeDb, openDb } from "./db/index.ts";
import { createV1Routine, listRuns } from "./db/routines.ts";
import { listStepRuns } from "./db/routine-step-runs.ts";
import { RoutinesRunner } from "./routines-runner.ts";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-queue-"));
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

describe("RoutinesRunner V1 queue concurrency", () => {
	test("a queued run waits for the running one to finish", async () => {
		const specYaml = `name: queued
concurrency: queue
trigger:
  - manual: {}
steps:
  - { type: wait, id: wait, duration_secs: 0.3 }
`;
		const spec = parseYaml(specYaml) as RoutineSpec;
		const routine = createV1Routine({ name: "queued", specYaml, spec, enabled: true });
		const runner = new RoutinesRunner();

		const first = runner.fire(routine.id, "manual", {});
		// The first fire has started synchronously — its row exists and its
		// step is in flight.
		await new Promise((r) => setTimeout(r, 50));

		const second = runner.fire(routine.id, "manual", {});
		await Promise.all([first, second]);
		runner.dispose();

		const runs = listRuns(routine.id, 10);
		expect(runs).toHaveLength(2);
		// Sort by startedAt so "first" is the earlier-started run.
		const byStartedAt = [...runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
		const firstRun = byStartedAt[0]!;
		const secondRun = byStartedAt[byStartedAt.length - 1]!;
		expect(secondRun).toBeDefined();
		// The second run started after the first ended — the queue serialized them.
		const firstStep = listStepRuns(firstRun!.id)[0];
		const secondStep = listStepRuns(secondRun!.id)[0];
		expect(firstStep?.startedAt).toBeDefined();
		expect(secondStep?.startedAt).toBeDefined();
		expect(new Date(secondStep!.startedAt).getTime()).toBeGreaterThanOrEqual(new Date(firstRun!.endedAt!).getTime());
	});
});
