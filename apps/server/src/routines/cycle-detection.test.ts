/**
 * Unit tests for the save-time event-trigger cycle check
 * (cycle-detection.ts). A saved routine whose event-trigger chain loops
 * back to itself is rejected at save time — the depth guard only bounds
 * the loop at runtime, it does not prevent it.
 *
 * Uses a real tmpdir database (same idiom as db/routines.test.ts).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";

import type { RoutineSpec } from "@omp-deck/protocol";

import { closeDb, openDb } from "../db/index.ts";
import { createV1Routine, listRoutines } from "../db/routines.ts";
import { findCycleFor } from "./cycle-detection.ts";

let dbDir: string | null = null;

beforeEach(() => {
	dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-deck-cycle-detection-"));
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

const FINISHED_YAML = (name: string) => `name: ${name}
trigger:
  - event:
      source: routine_finished
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

const TASK_YAML = (name: string) => `name: ${name}
trigger:
  - event:
      source: deck_task
      type: created
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;

function makeRoutine(name: string, yaml: string) {
	return createV1Routine({ name, specYaml: yaml, spec: parseYaml(yaml) as RoutineSpec });
}

describe("findCycleFor", () => {
	test("a finished-matching event trigger is a self-loop and is rejected", () => {
		const pending = { id: "<pending>", name: "pending-self", specYaml: FINISHED_YAML("pending-self") };
		const cycle = findCycleFor(pending);
		expect(cycle).not.toBeNull();
		expect(cycle!.length).toBeGreaterThanOrEqual(2);
		expect(cycle![0]).toBe("pending-self");
		expect(cycle![cycle!.length - 1]).toBe("pending-self");
	});

	test("a non-matching event trigger saves cleanly (no cycle)", () => {
		const pending = { id: "<pending>", name: "pending-task", specYaml: TASK_YAML("pending-task") };
		expect(findCycleFor(pending)).toBeNull();
	});

	test("a two-node cycle (self + other → self) is detected", () => {
		makeRoutine("routine-a", FINISHED_YAML("routine-a"));
		expect(listRoutines()).toHaveLength(1);

		// The pending node fires the same finished event routine-a listens for,
		// so the chain pending → routine-a → pending re-enters the saved routine.
		const pending = { id: "<pending>", name: "pending-loop", specYaml: FINISHED_YAML("pending-loop") };
		const cycle = findCycleFor(pending);
		expect(cycle).not.toBeNull();
		expect(cycle![0]).toBe("pending-loop");
		expect(cycle!).toContain("routine-a");
		expect(cycle![cycle!.length - 1]).toBe("pending-loop");
	});

	test("a filtering event trigger is treated as matchable (conservative)", () => {
		// Statically we cannot evaluate the filter — the routine is re-armed by
		// every matching finished event, so the conservative answer is cycle.
		const yaml = `name: pending-filtered
trigger:
  - event:
      source: routine_finished
      filter: "trigger.routine_id != 'self'"
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;
		const cycle = findCycleFor({ id: "<pending>", name: "pending-filtered", specYaml: yaml });
		expect(cycle).not.toBeNull();
		expect(cycle![0]).toBe("pending-filtered");
	});

	test("a type mismatch on routine_finished is not a match (no self-cycle)", () => {
		const yaml = `name: pending-moved
trigger:
  - event:
      source: routine_finished
      type: moved
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;
		expect(findCycleFor({ id: "<pending>", name: "pending-moved", specYaml: yaml })).toBeNull();
	});

	test("an unparseable spec counts as matchable (fail-safe, not silent)", () => {
		const cycle = findCycleFor({ id: "<pending>", name: "pending-garbage", specYaml: ":::not: valid: yaml" });
		expect(cycle).not.toBeNull();
		expect(cycle![0]).toBe("pending-garbage");
	});

	test("an event trigger matching finished events with a non-finished type matches", () => {
		// type unset is the common case — treated as matching regardless of the
		// dispatch type-stamped by the runner.
		const yaml = `name: pending-unset-type
trigger:
  - event:
      source: routine_finished
steps:
  - { type: wait, id: w, duration_secs: 1 }
`;
		const cycle = findCycleFor({ id: "<pending>", name: "pending-unset-type", specYaml: yaml });
		expect(cycle).not.toBeNull();
		expect(cycle![0]).toBe("pending-unset-type");
	});

	test("an update (real id, filter is dropped when replacing self) skips the self node", () => {
		const existing = makeRoutine("self-update", FINISHED_YAML("self-update"));
		// Updating the same routine with a finished-matching trigger: the pending
		// self-node is replaced (not doubled) and the chain is still self-cyclic.
		const cycle = findCycleFor({ id: existing.id, name: "self-update", specYaml: FINISHED_YAML("self-update") });
		expect(cycle).not.toBeNull();
		expect(cycle![0]).toBe("self-update");
		expect(cycle![cycle!.length - 1]).toBe("self-update");
	});
});
