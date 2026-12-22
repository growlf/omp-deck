/**
 * Honest lease guard — POST /sessions/:id/archive.
 *
 * The archive guard (applied to tailer-backed and not-loaded-in-deck sessions,
 * exempted for deck-owned) is lease-backed, not time-based: the kernel probe
 * decides whether an external omp process owns the session, so a live external
 * session is refused with 409 and a no-op is attempted only once the lease is
 * free.
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { buildRouter } from "./routes.ts";
import type { AgentBridge, SessionHandle } from "./bridge/types.ts";
import type { Config } from "./config.ts";
import type { RoutinesRunner } from "./routines-runner.ts";
import type { BridgeSupervisor } from "./bridge-supervisor.ts";
import type { MarketplaceService } from "./marketplace-service.ts";
import type { SkillsService } from "./skills-service.ts";
import type { AgentsService } from "./agents-service.ts";
import type { KbService } from "./kb-service.ts";
import type { MemoryService } from "./memory-service.ts";
import type { RoadmapService } from "./roadmap-service.ts";

interface StubHandleOptions {
	sessionId?: string;
	sessionFile?: string;
	isResumed?: boolean;
}

function makeHandle(opts: StubHandleOptions = {}): SessionHandle {
	const sessionId = opts.sessionId ?? "sess-1";
	return {
		sessionId,
		sessionFile: opts.sessionFile ?? `/tmp/${sessionId}.json`,
		cwd: "/tmp",
		isResumed: opts.isResumed ?? false,
		dispose: async () => {},
	} as unknown as SessionHandle;
}

function makeBridge(opts: { handle?: SessionHandle; leaseHeld?: boolean }): AgentBridge {
	const handle = opts.handle;
	return {
		getSession: () => handle,
		listSessions: async () => {
			if (handle) return [];
			return [
				{ id: "sess-1", path: opts.handle?.sessionFile ?? `/tmp/sess-1.json` } as never,
			];
		},
		sessionLeaseHeld: () => opts.leaseHeld ?? false,
		createSession: async () => makeHandle(),
		resumeSession: async () => makeHandle(),
		trackSubscriberAdded: () => {},
		trackSubscriberRemoved: () => {},
		bumpActivity: () => {},
		listModels: async () => [],
		subscribeUiFrames: () => () => {},
		respondToUiDialog: () => {},
		subscribePlanModeFrames: () => () => {},
		respondToPlanApproval: async () => "settled",
		dispose: async () => {},
	} as unknown as AgentBridge;
}

function makeConfig(): Config {
	return {
		host: "127.0.0.1",
		port: 0,
		webPort: 5173,
		defaultCwd: "/tmp",
		extraWorkspaces: [],
		devMode: false,
		idleTimeoutMs: 0,
		dbPath: "/tmp/deck.db",
		uploadsRoot: "/tmp/uploads",
		draftsRoot: "/tmp/drafts",
		autoStartCommand: null,
	} as Config;
}

function buildApp(bridge: AgentBridge) {
	return buildRouter(
		bridge,
		makeConfig(),
		{} as RoutinesRunner,
		{} as BridgeSupervisor,
		{} as MarketplaceService,
		{} as SkillsService,
		{} as AgentsService,
		{} as KbService,
		{} as MemoryService,
		{} as RoadmapService,
	);
}

describe("POST /sessions/:id/archive — honest lease guard", () => {
	let tmpDir: string;
	let savedHome: string | undefined;
	let savedUserProfile: string | undefined;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "live-session-archive-test-"));
		savedHome = process.env.HOME;
		savedUserProfile = process.env.USERPROFILE;
		process.env.HOME = tmpDir;
		delete process.env.USERPROFILE;
	});

	afterEach(() => {
		if (savedHome === undefined) delete process.env.HOME;
		else process.env.HOME = savedHome;
		if (savedUserProfile === undefined) delete process.env.USERPROFILE;
		else process.env.USERPROFILE = savedUserProfile;
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	function writeSessionFile(name: string): string {
		const file = path.join(tmpDir, name);
		fs.writeFileSync(
			file,
			JSON.stringify({ type: "session", id: "sess-1", cwd: "/tmp" }) + "\n",
			"utf8",
		);
		return file;
	}

	test("deck-owned session archives even when the lease is held", async () => {
		const file = writeSessionFile("deck-owned.jsonl");
		const handle = makeHandle({ sessionFile: file, isResumed: false });
		const app = buildApp(makeBridge({ handle, leaseHeld: true }));
		const res = await app.request("/sessions/sess-1/archive", { method: "POST" });
		expect(res.status).toBe(200);
	});

	test("tailer-backed session is refused with 409 while the lease is held", async () => {
		const file = writeSessionFile("tailer-held.jsonl");
		const handle = makeHandle({ sessionFile: file, isResumed: true });
		const app = buildApp(makeBridge({ handle, leaseHeld: true }));
		const res = await app.request("/sessions/sess-1/archive", { method: "POST" });
		expect(res.status).toBe(409);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("live");
		// File untouched — no archive happened.
		expect(fs.existsSync(file)).toBe(true);
	});

	test("tailer-backed session archives once the lease is free", async () => {
		const file = writeSessionFile("tailer-free.jsonl");
		const handle = makeHandle({ sessionFile: file, isResumed: true });
		const app = buildApp(makeBridge({ handle, leaseHeld: false }));
		const res = await app.request("/sessions/sess-1/archive", { method: "POST" });
		expect(res.status).toBe(200);
		// File was moved into the tmp-HOME archive dir.
		expect(fs.existsSync(file)).toBe(false);
	});

	test("not loaded in deck: 409 while held, archives once free", async () => {
		const file = writeSessionFile("not-loaded.jsonl");
		// listSessions must find the file — no handle in deck.
		const heldBridge = makeBridge({ leaseHeld: true });
		heldBridge.listSessions = async () => [
			{ id: "sess-1", path: file } as never,
		];
		const appHeld = buildApp(heldBridge);
		const resHeld = await appHeld.request("/sessions/sess-1/archive", { method: "POST" });
		expect(resHeld.status).toBe(409);
		expect(fs.existsSync(file)).toBe(true);

		const freeBridge = makeBridge({ leaseHeld: false });
		freeBridge.listSessions = async () => [
			{ id: "sess-1", path: file } as never,
		];
		const appFree = buildApp(freeBridge);
		const resFree = await appFree.request("/sessions/sess-1/archive", { method: "POST" });
		expect(resFree.status).toBe(200);
		expect(fs.existsSync(file)).toBe(false);
	});
});
