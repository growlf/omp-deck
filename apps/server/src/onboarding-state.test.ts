/**
 * Onboarding-state detection tests.
 *
 * Coverage:
 *   - markOnboardingComplete persists a flag readable by getOnboardingState
 *   - resetOnboardingForTests removes the persisted flag
 *   - skipped=true round-trips through the flag
 *   - composite fields include kbRoot + kbExists + startCommandExists + configExists
 *
 * The flag is the ONLY signal: flag missing → needsOnboarding: true,
 * regardless of whether any provider, tasks, or sessions exist. The
 * integration smoke runs at the end of the PR work to exercise live
 * DB + live auth-storage paths; the unit tests cover the flag machinery.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { getOnboardingState, markOnboardingComplete, resetOnboardingForTests } from "./onboarding-state.ts";

let savedDataDir: string | undefined;
let tmpDir: string;

beforeEach(() => {
	savedDataDir = process.env.OMP_DECK_DATA_DIR;
	tmpDir = mkdtempSync(path.join(os.tmpdir(), "omp-deck-onboarding-"));
	process.env.OMP_DECK_DATA_DIR = tmpDir;
	resetOnboardingForTests();
});

afterEach(() => {
	if (savedDataDir === undefined) delete process.env.OMP_DECK_DATA_DIR;
	else process.env.OMP_DECK_DATA_DIR = savedDataDir;
	try {
		rmSync(tmpDir, { recursive: true, force: true });
	} catch {
		/* best-effort */
	}
});

describe("onboarding-state", () => {
	test("markOnboardingComplete persists and getOnboardingState reads back", async () => {
		markOnboardingComplete(false);
		const state = await getOnboardingState();
		expect(state.needsOnboarding).toBe(false);
		expect(state.skipped).toBe(false);
		expect(state.completedAt).toBeTruthy();
		expect(state.version).toBeGreaterThan(0);
	});

	test("skipped=true round-trips", async () => {
		markOnboardingComplete(true);
		const state = await getOnboardingState();
		expect(state.needsOnboarding).toBe(false);
		expect(state.skipped).toBe(true);
	});

	test("resetOnboardingForTests clears the flag → needsOnboarding: true", async () => {
		markOnboardingComplete(false);
		expect((await getOnboardingState()).needsOnboarding).toBe(false);
		resetOnboardingForTests();
		// Flag gone → the gate routes to the wizard or config check.
		const state = await getOnboardingState();
		expect(state.needsOnboarding).toBe(true);
	});

	test("composite state includes kbRoot + kbExists + startCommandExists + configExists fields", async () => {
		markOnboardingComplete(false);
		const state = await getOnboardingState();
		expect(typeof state.kbRoot).toBe("string");
		expect(state.kbRoot.length).toBeGreaterThan(0);
		expect(typeof state.kbExists).toBe("boolean");
		expect(typeof state.kbWritable).toBe("boolean");
		expect(typeof state.startCommandExists).toBe("boolean");
		expect(Array.isArray(state.providers)).toBe(true);
		expect(typeof state.configExists).toBe("boolean");
	});
});
