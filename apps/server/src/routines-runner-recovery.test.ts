import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";

import { closeDb, openDb } from "./db/index.ts";
import {
	createV1Routine,
	getRun,
	listInFlightRuns,
	startRun,
} from "./db/routines.ts";
import { RoutinesRunner } from "./routines-runner.ts";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-recovery-"));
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

function makeRoutine(name: string) {
	const specYaml = `name: ${name}
trigger:
  - event:
      source: deck_task
steps: []
`;
	const spec = parseYaml(specYaml) as RoutineSpec;
	return createV1Routine({ name, specYaml, spec, enabled: true });
}

describe("RoutinesRunner boot recovery", () => {
	test("finalizes in-flight runs as failed with 'server restarted mid-run'", () => {
		const routine = makeRoutine("orphan");
		const run = startRun(routine.id, "manual");
		expect(listInFlightRuns()).toHaveLength(1);

		const runner = new RoutinesRunner();
		runner.start();
		runner.dispose();

		const final = getRun(run.id);
		expect(final?.endedAt).toBeDefined();
		expect(final?.abortReason).toBe("failure");
		expect(final?.error).toBe("server restarted mid-run");
		expect(final?.abortedAt).toBeDefined();
		expect(listInFlightRuns()).toHaveLength(0);
	});

	test("a no-op boot with no in-flight runs does not throw", () => {
		const runner = new RoutinesRunner();
		expect(() => runner.start()).not.toThrow();
		runner.dispose();
	});
});
