/**
 * PR #30 — honest session-lease guard on the archive route.
 *
 * liveGuardError must only apply to tailer-backed (external) handles: the deck
 * itself holds the lease for the sessions it owns, so guarding a deck-owned
 * session would return a false "external process owns it" 409. A deck-owned
 * active session can still be archived (mirroring rename/delete guards).
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import { buildRouter } from "./routes.ts";
import type { AgentBridge } from "./bridge/types.ts";
import type { SessionHandle } from "./bridge/types.ts";
import type { Config } from "./config.ts";
import type { RoutinesRunner } from "./routines-runner.ts";
import type { BridgeSupervisor } from "./bridge-supervisor.ts";
import type { MarketplaceService } from "./marketplace-service.ts";
import type { SkillsService } from "./skills-service.ts";
import type { AgentsService } from "./agents-service.ts";
import type { KbService } from "./kb-service.ts";
import type { MemoryService } from "./memory-service.ts";
import type { RoadmapService } from "./roadmap-service.ts";

interface StubOpts {
	sessionId?: string;
	isResumed?: boolean;
	leaseHeld?: boolean | null;
	sessionFile?: string;
	disposeCount?: { count: number };
}

function makeHandle(opts: StubOpts): SessionHandle {
	const sessionId = opts.sessionId ?? "sess-archive";
	return {
		sessionId,
		isResumed: opts.isResumed ?? false,
		sessionFile: opts.sessionFile ?? `/tmp/${sessionId}.jsonl`,
		cwd: "/tmp",
		dispose: async () => {
			if (opts.disposeCount) opts.disposeCount.count++;
		},
	} as unknown as SessionHandle;
}

function makeBridge(opts: {
	handle?: SessionHandle;
	leaseHeld: boolean | null;
	listSessions?: Array<{ id: string; path?: string }>;
}): AgentBridge {
	return {
		createSession: async () => opts.handle as SessionHandle,
		resumeSession: async () => opts.handle as SessionHandle,
		getSession: () => opts.handle,
		listSessions: async () => opts.listSessions ?? [],
		sessionLeaseHeld: () => opts.leaseHeld,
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

describe("archive session-lease guard", () => {
	let tmp: string;
	let originalHome: string | undefined;
	let originalUserProfile: string | undefined;

	beforeEach(() => {
		tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deck-archive-test-"));
		originalHome = process.env.HOME;
		originalUserProfile = process.env.USERPROFILE;
		process.env.HOME = tmp;
		delete process.env.USERPROFILE;
	});

	afterEach(() => {
		if (originalHome !== undefined) process.env.HOME = originalHome;
		else delete process.env.HOME;
		if (originalUserProfile !== undefined) process.env.USERPROFILE = originalUserProfile;
		fs.rmSync(tmp, { recursive: true, force: true });
	});

	test("deck-owned active session is archived even when the deck holds the lease", async () => {
		const filePath = path.join(tmp, "session.jsonl");
		fs.writeFileSync(filePath, "{}\n");
		const disposeCount = { count: 0 };
		const handle = makeHandle({
			sessionId: "sess-alive",
			isResumed: false,
			sessionFile: filePath,
			disposeCount,
		});
		const bridge = makeBridge({ handle, leaseHeld: true });
		const app = buildApp(bridge);
		const res = await app.request("/sessions/sess-alive/archive", { method: "POST" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as { archivedTo?: string };
		expect(body.archivedTo).toBe("session.jsonl");
		// File moved out of the live path into the deck's archive dir.
		expect(fs.existsSync(filePath)).toBe(false);
		expect(fs.existsSync(path.join(tmp, ".omp", "agent", "sessions-archive", "session.jsonl"))).toBe(true);
		expect(disposeCount.count).toBe(1);
	});

	test("tailer-backed (external) session is refused with 409 session-live while the lease is held", async () => {
		const filePath = path.join(tmp, "session.jsonl");
		fs.writeFileSync(filePath, "{}\n");
		const disposeCount = { count: 0 };
		const handle = makeHandle({
			sessionId: "sess-live",
			isResumed: true,
			sessionFile: filePath,
			disposeCount,
		});
		const bridge = makeBridge({ handle, leaseHeld: true });
		const app = buildApp(bridge);
		const res = await app.request("/sessions/sess-live/archive", { method: "POST" });
		expect(res.status).toBe(409);
		const body = (await res.json()) as { error?: string; code?: string };
		expect(body.code).toBe("session-live");
		// Refused before any movement — file stays in place, handle not disposed.
		expect(fs.existsSync(filePath)).toBe(true);
		expect(disposeCount.count).toBe(0);
	});

	test("not-loaded-in-deck session with a held lease is refused (file stays put)", async () => {
		const filePath = path.join(tmp, "session.jsonl");
		fs.writeFileSync(filePath, "{}\n");
		const bridge = makeBridge({
			leaseHeld: true,
			listSessions: [{ id: "sess-not-loaded", path: filePath }],
		});
		const app = buildApp(bridge);
		const res = await app.request("/sessions/sess-not-loaded/archive", { method: "POST" });
		expect(res.status).toBe(409);
		const body = (await res.json()) as { code?: string };
		expect(body.code).toBe("session-live");
		expect(fs.existsSync(filePath)).toBe(true);
	});

	test("not-loaded-in-deck session with a free lease is archived", async () => {
		const filePath = path.join(tmp, "session.jsonl");
		fs.writeFileSync(filePath, "{}\n");
		const bridge = makeBridge({
			leaseHeld: false,
			listSessions: [{ id: "sess-not-loaded", path: filePath }],
		});
		const app = buildApp(bridge);
		const res = await app.request("/sessions/sess-not-loaded/archive", { method: "POST" });
		expect(res.status).toBe(200);
		expect(fs.existsSync(filePath)).toBe(false);
	});

	test("tailer-backed session archives once the lease is free", async () => {
		const filePath = path.join(tmp, "session.jsonl");
		fs.writeFileSync(filePath, "{}\n");
		const disposeCount = { count: 0 };
		const handle = makeHandle({
			sessionId: "sess-free",
			isResumed: true,
			sessionFile: filePath,
			disposeCount,
		});
		const bridge = makeBridge({ handle, leaseHeld: false });
		const app = buildApp(bridge);
		const res = await app.request("/sessions/sess-free/archive", { method: "POST" });
		expect(res.status).toBe(200);
		expect(disposeCount.count).toBe(1);
		expect(fs.existsSync(filePath)).toBe(false);
	});
});
