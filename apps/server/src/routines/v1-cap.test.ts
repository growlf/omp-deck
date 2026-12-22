import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";

import { closeDb, openDb } from "../db/index.ts";
import { createV1Routine, getRun, startRun } from "../db/routines.ts";
import { runV1Pipeline } from "./v1-runner.ts";
import type { V1FinalizeData } from "./v1-runner.ts";
import type { RoutineSpec } from "@omp-deck/protocol";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-v1-cap-"));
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

function makeRoutine(specYaml: string) {
	const spec = parseYaml(specYaml) as RoutineSpec;
	return createV1Routine({ name: "cap", specYaml, spec, enabled: true });
}

describe("runV1Pipeline wall-clock cap", () => {
	test("a step running longer than capMs aborts with 'timeout'", async () => {
		const specYaml = `name: cap
trigger:
  - manual: {}
steps:
  - { type: wait, id: slow-wait, duration_secs: 10 }
`;
		const routine = makeRoutine(specYaml);
		const run = startRun(routine.id, "manual");
		const controller = new AbortController();
		let finalizeData: V1FinalizeData | undefined;

		const result = await runV1Pipeline({
			routine,
			spec: parseYaml(specYaml) as RoutineSpec,
			runId: run.id,
			triggerKind: "manual",
			triggerPayload: {},
			abortSignal: controller.signal,
			defaultCwd: dbDir!,
			agentSandboxRoot: path.join(dbDir!, "routine-runs"),
			capMs: 150,
			onFinalize: (d) => {
				finalizeData = d;
			},
		});

		expect(result.status).toBe("failed");
		expect(result.abortReason).toBe("timeout");
		expect(finalizeData?.status).toBe("failed");
		expect(finalizeData?.abortReason).toBe("timeout");

		const final = getRun(run.id);
		expect(final?.endedAt).toBeDefined();
		expect(final?.abortReason).toBe("timeout");
		expect(final?.error).toBe("aborted: timeout");
		expect(final?.exitCode).toBeUndefined();
	});

	test("a run that finishes within the cap succeeds", async () => {
		const specYaml = `name: cap-fast
trigger:
  - manual: {}
steps:
  - { type: wait, id: quick-wait, duration_secs: 0.01 }
`;
		const routine = makeRoutine(specYaml);
		const run = startRun(routine.id, "manual");
		const controller = new AbortController();

		const result = await runV1Pipeline({
			routine,
			spec: parseYaml(specYaml) as RoutineSpec,
			runId: run.id,
			triggerKind: "manual",
			triggerPayload: {},
			abortSignal: controller.signal,
			defaultCwd: dbDir!,
			agentSandboxRoot: path.join(dbDir!, "routine-runs"),
			capMs: 5000,
		});

		expect(result.status).toBe("success");

		const final = getRun(run.id);
		expect(final?.endedAt).toBeDefined();
		expect(final?.exitCode).toBe(0);
		expect(final?.abortReason).toBeUndefined();
	});
});
