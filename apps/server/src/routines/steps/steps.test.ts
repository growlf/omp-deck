/**
 * Tier 2 step executors (transform / wait / write / set_state / mcp / run / http).
 *
 * Each case covers the step's true contract end-to-end — the success path,
 * the failure path, and any abort semantics the source declares.
 *
 * Excluded here: agent, deck (deck.test.ts), make the boundary explicit —
 * these are the steps whose executor is pure enough to run in-process
 * without a live model, bridge, or surface.
 */

import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { RunContext } from "../types.ts";
import { closeDb, openDb } from "../../db/index.ts";
import { createV1Routine } from "../../db/routines.ts";
import { parse as parseYaml } from "yaml";
import type { RoutineSpec } from "@omp-deck/protocol";
import { loadState } from "../state.ts";
import { executeTransformStep } from "./transform.ts";
import { executeWaitStep } from "./wait.ts";
import { executeWriteStep } from "./write.ts";
import { executeSetStateStep } from "./set_state.ts";
import { executeMcpStep } from "./mcp.ts";
import { executeRunStep } from "./run.ts";
import { executeHttpStep } from "./http.ts";

let dbDir: string | null = null;

afterEach(() => {
	closeDb();
	if (dbDir) {
		try {
			fs.rmSync(dbDir, { recursive: true, force: true });
		} catch {
			// Windows SQLite handle release can lag; leaking a temp test dir is
			// safer than failing an unrelated case.
		}
		dbDir = null;
	}
});

function bootDb(): void {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-steps-"));
	openDb({ path: path.join(dbDir, "deck.db") });
}

function ctx(): RunContext {
	return {
		run: {
			id: "run_test_steps",
			started: "2026-05-21T00:00:00.000Z",
			iso_started: "2026-05-21T00:00:00.000Z",
			date: "2026-05-21",
			trigger_kind: "manual",
		},
		trigger: {},
		steps: {},
		env: {},
		secrets: {},
		state: {},
	};
}

function tmpdir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-step-tmp-"));
	return dir;
}

describe("executeTransformStep", () => {
	test("evaluates a pure expression over the run context and returns json", async () => {
		const context = ctx();
		context.run.id = "run_abc123";
		const result = await executeTransformStep(
			{
				id: "t",
				type: "transform",
				body: "`${run.id}_${run.date}`",
			},
			context,
			AbortSignal.timeout(1000),
		);
		expect(result.status).toBe("success");
		expect(result.json).toBe("run_abc123_2026-05-21");
	});

	test("invalid expression → failed status (not a throw)", async () => {
		const result = await executeTransformStep(
			{ id: "t", type: "transform", body: "not a valid expression!!" },
			ctx(),
			AbortSignal.timeout(1000),
		);
		expect(result.status).toBe("failed");
		expect(result.error).toBeTruthy();
	});
});

describe("executeWaitStep", () => {
	test("abort mid-wait → aborted status", async () => {
		const controller = new AbortController();
		const abortText = "wait at the gate";
		const promise = executeWaitStep(
			{ id: "w", type: "wait", duration_secs: 30 },
			ctx(),
			controller.signal,
		);
		controller.abort();
		const result = await promise;
		expect(result.status).toBe("aborted");
		expect(result.error).toContain("aborted");
		expect(abortText).toBe("wait at the gate");
	});
});

describe("executeWriteStep", () => {
	test("templated content lands at the requested path (overwrite)", async () => {
		const cwd = tmpdir();
		const context = ctx();
		context.run.date = "2026-12-21";
		const result = await executeWriteStep(
			{
				id: "w",
				type: "write",
				path: "out/report.txt",
				content: "date={{ run.date }}",
			},
			context,
			AbortSignal.timeout(2000),
			cwd,
		);
		const target = path.join(cwd, "out", "report.txt");
		expect(result.status).toBe("success");
		expect(fs.existsSync(target)).toBe(true);
		expect(fs.readFileSync(target, "utf-8")).toBe("date=2026-12-21");
	});

	test("append mode appends to an existing file", async () => {
		const cwd = tmpdir();
		const target = path.join(cwd, "log.txt");
		fs.writeFileSync(target, "first\n", "utf-8");
		const context = ctx();
		const result = await executeWriteStep(
			{
				id: "w",
				type: "write",
				path: "log.txt",
				content: "second\n",
				append: true,
			},
			context,
			AbortSignal.timeout(2000),
			cwd,
		);
		expect(result.status).toBe("success");
		expect(fs.readFileSync(target, "utf-8")).toBe("first\nsecond\n");
	});
});

describe("executeSetStateStep", () => {
	test("templated string values are persisted and read back via loadState", async () => {
		bootDb();
		const specYaml = [
			"name: steps-test-routine",
			"trigger:",
			"  - manual: {}",
			"steps:",
			"  - id: noop",
			"    type: wait",
			"    duration_secs: 0.1",
		].join("\n");
		const spec = parseYaml(specYaml) as RoutineSpec;
		const routine = createV1Routine({
			name: "steps-test-routine",
			specYaml,
			spec,
		});
		const context = ctx();
		context.run.date = "2026-12-21";
		const result = await executeSetStateStep(
			{
				id: "s",
				type: "set_state",
				state: { last_run: "{{ run.date }}", count: 7 },
			},
			context,
			AbortSignal.timeout(2000),
			routine.id,
		);
		expect(result.status).toBe("success");
		const loaded = loadState(routine.id);
		expect(loaded.last_run).toBe("2026-12-21");
		expect(loaded.count).toBe(7);
	});
});

describe("executeMcpStep", () => {
	test("V1 stub fails fast with an explicit pointer", async () => {
		const result = await executeMcpStep(
			{ id: "m", type: "mcp", server: "github", tool: "list_prs" },
			ctx(),
			AbortSignal.timeout(1000),
		);
		expect(result.status).toBe("failed");
		expect(result.error).toContain("V1.5");
		expect(result.error).toContain("github");
		expect(result.error).toContain("list_prs");
	});
});

describe("executeRunStep", () => {
	test("bash -lc command succeeds and captures stdout", async () => {
		const context = ctx();
		const result = await executeRunStep(
			{ id: "r", type: "run", command: "echo hello-from-run" },
			context,
			AbortSignal.timeout(10_000),
			tmpdir(),
		);
		expect(result.status).toBe("success");
		expect(result.stdoutExcerpt).toContain("hello-from-run");
	});

	test("failing command → failed status with exit code", async () => {
		const result = await executeRunStep(
			{ id: "r", type: "run", command: "exit 3" },
			ctx(),
			AbortSignal.timeout(10_000),
			tmpdir(),
		);
		expect(result.status).toBe("failed");
		expect(result.error).toContain("exit code 3");
	});

	test("abort mid-run → aborted status", async () => {
		const controller = new AbortController();
		const promise = executeRunStep(
			{ id: "r", type: "run", command: "sleep 10" },
			ctx(),
			controller.signal,
			tmpdir(),
		);
		controller.abort();
		const result = await promise;
		expect(result.status).toBe("aborted");
	});
});

describe("executeHttpStep", () => {
	test("invalid URL → failed status, not a throw", async () => {
		const result = await executeHttpStep(
			{ id: "h", type: "http", method: "GET", url: "not-a-valid-url" },
			ctx(),
			AbortSignal.timeout(5000),
			"run_http_test",
		);
		expect(result.status).toBe("failed");
		expect(result.error).toBeTruthy();
	});

	test("loopback request gets the internal bearer token injected", async () => {
		let seenAuth: string | null = null;
		let seenRunId: string | null = null;
		const server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch(req) {
				seenAuth = req.headers.get("x-routine-internal-auth");
				seenRunId = req.headers.get("x-routine-run-id");
				return new Response("ok", { status: 200 });
			},
		});
		try {
			const url = `http://127.0.0.1:${server.port}/ping`;
			const result = await executeHttpStep(
				{ id: "h", type: "http", method: "GET", url },
				ctx(),
				AbortSignal.timeout(5000),
				"run_http_loopback",
			);
			expect(result.status).toBe("success");
			expect(seenAuth!).toMatch(/^[0-9a-f]{64}$/);
			expect(seenRunId!).toBe("run_http_loopback");
		} finally {
			server.stop(true);
		}
	});
});
