/**
 * Feature 1 — confirmed fresh session creation.
 *
 * POST /sessions must verify that a freshly-created session actually exists
 * (is retrievable via `bridge.getSession(sessionId)`) BEFORE returning 200.
 * If verification fails, the half-created session is disposed and the route
 * responds 502 with a JSON error. The resumeFromPath path must not be
 * regressed (existing behavior: no extra verification, 200 on success).
 */
import { describe, expect, test } from "bun:test";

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

interface StubHandleOptions {
	sessionId?: string;
	disposeCount?: { count: number };
}

function makeHandle(opts: StubHandleOptions = {}): SessionHandle {
	const sessionId = opts.sessionId ?? "sess-1";
	return {
		sessionId,
		sessionFile: `/tmp/${sessionId}.json`,
		cwd: "/tmp",
		dispose: async () => {
			if (opts.disposeCount) opts.disposeCount.count++;
		},
	} as unknown as SessionHandle;
}

interface BridgeStubOptions {
	createResult?: SessionHandle;
	getSessionResult?: SessionHandle | undefined;
	resumeResult?: SessionHandle;
	getSessionCall?: () => SessionHandle | undefined;
}

function makeBridge(opts: BridgeStubOptions): AgentBridge {
	const handle = opts.createResult ?? makeHandle();
	return {
		createSession: async () => handle,
		resumeSession: async () => opts.resumeResult ?? handle,
		getSession: opts.getSessionCall ?? (() => opts.getSessionResult),
		listSessions: async () => [],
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

describe("POST /sessions fresh-session confirmation", () => {
	test("fresh create: 200 when getSession returns the handle", async () => {
		const handle = makeHandle({ sessionId: "sess-fresh" });
		const app = buildApp(makeBridge({ createResult: handle, getSessionResult: handle }));
		const res = await app.request("/sessions", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ cwd: "/tmp" }),
		});
		expect(res.status).toBe(200);
		const body = await res.json() as { sessionId: string };
		expect(body.sessionId).toBe("sess-fresh");
	});

	test("fresh create: 502 + cleanup when getSession returns undefined", async () => {
		const disposeCount = { count: 0 };
		const handle = makeHandle({ sessionId: "sess-ghost", disposeCount });
		const app = buildApp(
			makeBridge({ createResult: handle, getSessionResult: undefined }),
		);
		const res = await app.request("/sessions", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ cwd: "/tmp" }),
		});
		expect(res.status).toBe(502);
		const body = await res.json() as { error?: string };
		expect(typeof body.error).toBe("string");
		expect(disposeCount.count).toBe(1);
	});

	test("fresh create: verification failure disposes handle even when getSession throws", async () => {
		const disposeCount = { count: 0 };
		const handle = makeHandle({ sessionId: "sess-ghost-2", disposeCount });
		const bridge = makeBridge({
			createResult: handle,
			getSessionCall: () => {
				throw new Error("boom");
			},
		});
		const app = buildApp(bridge);
		const res = await app.request("/sessions", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ cwd: "/tmp" }),
		});
		expect(res.status).toBe(502);
		expect(disposeCount.count).toBe(1);
	});

	test("resume path: 200 unchanged even when getSession returns undefined (no verification)", async () => {
		const handle = makeHandle({ sessionId: "sess-resumed" });
		const disposeCount = { count: 0 };
		const app = buildApp(
			makeBridge({
				resumeResult: makeHandle({ sessionId: "sess-resumed", disposeCount }),
				getSessionResult: undefined,
			}),
		);
		const res = await app.request("/sessions", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ cwd: "/tmp", resumeFromPath: "/tmp/some-session.json" }),
		});
		expect(res.status).toBe(200);
		const body = await res.json() as { sessionId: string };
		expect(body.sessionId).toBe("sess-resumed");
		expect(disposeCount.count).toBe(0);
	});
});
