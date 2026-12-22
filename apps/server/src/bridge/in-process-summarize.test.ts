/**
 * Tests for the P1 ownership refinement in listSessions:
 * - disk-only rows → probeSessionLeases held → external: true;
 * - disk-only rows → unknown → keep the mtime-window fallback flag;
 * - disk-only rows → free → flag omitted (probe beats the heuristic);
 * - deck-live rows → active-map guard wins (tailer → external: true;
 *   managed → omitted), mtime/probe never consulted.
 *
 * The SDK's SessionManager + probeSessionLeases are mocked at the module
 * seam (the same seam as tests elsewhere in this bridge) so no real
 * session leases or session files are required. The mtime fallback is
 * exercised with a real temp file.
 */
import { beforeEach, describe, expect, test, mock } from "bun:test";
import type { SessionSummary } from "@omp-deck/protocol";
import { mkdtempSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

interface FakeRecord {
	id: string;
	path: string;
	cwd: string;
	title?: string;
	messageCount: number;
	created: Date;
	modified: Date;
}

let records: FakeRecord[] = [];
let probe: { held: string[]; unknown: string[] } = { held: [], unknown: [] };

// Dynamic imports, not static: mock.module must register before the SDK and the
// bridge module graph evaluate, so a static import here would evaluate the real
// SDK first and defeat the mock. This is the one place the rule exception applies.
const real = await import("@oh-my-pi/pi-coding-agent");
mock.module("@oh-my-pi/pi-coding-agent", () => ({
	...real,
	probeSessionLeases: (ids: readonly string[]) => ({
		held: (probe.held as string[]).filter((id) => ids.includes(id)),
		unknown: (probe.unknown as string[]).filter((id) => ids.includes(id)),
	}),
	SessionManager: {
		...real.SessionManager,
		list: async () => records,
		listAll: async () => records,
	},
}));

// The bridge imports listAllSessions from the session/session-listing
// subpath — mock that too, or the unscoped path would scan the real dir.
mock.module("@oh-my-pi/pi-coding-agent/session/session-listing", () => ({
	listAllSessions: async () => records,
}));

const { InProcessAgentBridge } = await import("./in-process.ts"); // after mock registration

function tempFile(content = "session\n"): string {
	const dir = mkdtempSync(path.join(tmpdir(), "deck-summarize-"));
	const filePath = path.join(dir, "session.jsonl");
	writeFileSync(filePath, content);
	return filePath;
}

function makeBridge(): InstanceType<typeof InProcessAgentBridge> {
	// idleTimeoutMs: 0 disables the reaper so tests stay deterministic.
	return new InProcessAgentBridge({ idleTimeoutMs: 0 });
}

function makeRecord(id: string, filePath: string): FakeRecord {
	return {
		id,
		path: filePath,
		cwd: "/tmp",
		title: `session ${id}`,
		messageCount: 1,
		created: new Date(Date.now() - 60_000),
		modified: new Date(Date.now() - 60_000),
	};
}

function activeEntry(isResumed: boolean): { handle: { isResumed: boolean }; lastActivityAt: number; turnInFlight: boolean; subscribers: Set<string> } {
	return {
		handle: { isResumed },
		lastActivityAt: Date.now(),
		turnInFlight: false,
		subscribers: new Set(),
	};
}

async function list(bridge: InstanceType<typeof InProcessAgentBridge>, recordsToList: FakeRecord[]): Promise<SessionSummary[]> {
	records = recordsToList;
	return await bridge.listSessions({});
}

describe("listSessions ownership flag (P1)", () => {
	beforeEach(() => {
		records = [];
		probe = { held: [], unknown: [] };
	});

	test("disk-only row held by a live process → external: true", async () => {
		const filePath = tempFile();
		records = [makeRecord("disk-held", filePath)];
		probe = { held: ["disk-held"], unknown: [] };

		const bridge = makeBridge();
		const out = await list(bridge, [makeRecord("disk-held", filePath)]);

		expect(out).toHaveLength(1);
		expect(out[0]?.id).toBe("disk-held");
		expect(out[0]?.external).toBe(true);
	});

	test("disk-only row free (probe omits it) → external flag omitted even when file was recently modified", async () => {
		const filePath = tempFile(); // mtime = now → mtime fallback would claim true
		probe = { held: [], unknown: [] };
		const out = await list(makeBridge(), [makeRecord("disk-free", filePath)]);

		expect(out[0]?.external).toBeUndefined();
	});

	test("disk-only row free + stale file → omitted", async () => {
		const filePath = tempFile();
		const stale = new Date(Date.now() - 5 * 60_000);
		utimesSync(filePath, stale, stale);
		probe = { held: [], unknown: [] };
		const out = await list(makeBridge(), [makeRecord("disk-stale", filePath)]);

		expect(out[0]?.external).toBeUndefined();
	});

	test("disk-only row unknown (probe cannot probe) → mtime-window flag kept only when file is recent", async () => {
		const filePath = tempFile(); // recent mtime
		probe = { held: [], unknown: ["disk-unknown"] };
		const out = await list(makeBridge(), [makeRecord("disk-unknown", filePath)]);

		expect(out[0]?.external).toBe(true);
	});

	test("disk-only row unknown + stale file → omitted (no mtime flag)", async () => {
		const filePath = tempFile();
		const stale = new Date(Date.now() - 5 * 60_000);
		utimesSync(filePath, stale, stale);
		probe = { held: [], unknown: ["disk-unknown-stale"] };
		const out = await list(makeBridge(), [makeRecord("disk-unknown-stale", filePath)]);

		expect(out[0]?.external).toBeUndefined();
	});

	test("deck-live managed row → omitted (active map beats file signals)", async () => {
		const filePath = tempFile(); // recent mtime — heuristic would claim external
		const bridge = makeBridge();
		(bridge as unknown as { active: Map<string, unknown> }).active.set(
			"live-managed",
			activeEntry(false),
		);
		probe = { held: ["live-managed"], unknown: [] }; // probe would also claim external
		const out = await list(bridge, [makeRecord("live-managed", filePath)]);

		expect(out[0]?.external).toBeUndefined();
	});

	test("deck-live tailer row → external: true (active map wins)", async () => {
		const filePath = tempFile();
		const bridge = makeBridge();
		(bridge as unknown as { active: Map<string, unknown> }).active.set(
			"live-tailer",
			activeEntry(true),
		);
		probe = { held: ["live-tailer"], unknown: [] };
		const out = await list(bridge, [makeRecord("live-tailer", filePath)]);

		expect(out[0]?.external).toBe(true);
	});

	test("disk-only row with empty path → omitted (empty file path cannot be heuristic-flagged)", async () => {
		probe = { held: [], unknown: [] };
		const record: FakeRecord = { ...makeRecord("pathless", ""), path: "" };
		const out = await list(makeBridge(), [record]);

		expect(out[0]?.external).toBeUndefined();
	});
});
