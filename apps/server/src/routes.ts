import { Hono } from "hono";
import type {
	CreateSessionRequest,
	CreateSessionResponse,
	ListModelsResponse,
	ListSessionsResponse,
	ListWorkspacesResponse,
	ListWorktreesResponse,
	RestartServerResponse,
	WorkspaceEntry,
} from "@omp-deck/protocol";
import { isPrimaryCheckout, listWorktrees, primaryCheckoutWarning } from "./worktrees.ts";

import type { Config } from "./config.ts";
import { logger } from "./log.ts";
import { auditEvent } from "./audit.ts";
import { getBuildInfo } from "./build-info.ts";
import { getUpdateCheck } from "./update-check.ts";
import type { AgentBridge, SessionHandle } from "./bridge/types.ts";
import fs from "node:fs";
import { archiveSessionFile, rewriteSessionTitle } from "./jsonl-tailer.ts";
import { SessionLiveError } from "./bridge/types.ts";
import { isLoopbackRequest } from "./routes-settings.ts";
import path from "node:path";

const log = logger("routes");

import { buildTasksRouter } from "./routes-tasks.ts";
import { buildSettingsRouter } from "./routes-settings.ts";
import { buildRoutinesRouter } from "./routes-routines.ts";
import { buildHooksRouter } from "./routes-hooks.ts";
import { buildInboxRouter } from "./routes-inbox.ts";
import { buildUtilityRouter } from "./routes-cron.ts";
import { buildSlashCommandsRouter } from "./routes-slash-commands.ts";
import { buildFsRouter } from "./routes-fs.ts";
import { buildBridgesRouter } from "./routes-bridges.ts";
import { buildMarketplaceRouter } from "./routes-marketplace.ts";
import { buildSkillsRouter } from "./routes-skills.ts";
import { buildAgentsRouter } from "./routes-agents.ts";
import { buildKbRouter } from "./routes-kb.ts";
import { buildMemoryRouter } from "./routes-memory.ts";
import { buildRoadmapRouter } from "./routes-roadmap.ts";
import { buildUploadsRouter } from "./routes-uploads.ts";
import { buildOrientationRouter } from "./routes-orientation.ts";
import { buildAuthOAuthRouter } from "./routes-auth-oauth.ts";
import { buildOnboardingRouter } from "./routes-onboarding.ts";
import { buildConfigCheckRouter } from "./routes-config-check.ts";
import type { RoutinesRunner } from "./routines-runner.ts";
import type { BridgeSupervisor } from "./bridge-supervisor.ts";
import type { MarketplaceService } from "./marketplace-service.ts";
import type { SkillsService } from "./skills-service.ts";
import type { AgentsService } from "./agents-service.ts";
import type { KbService } from "./kb-service.ts";
import type { MemoryService } from "./memory-service.ts";
import type { RoadmapService } from "./roadmap-service.ts";
import {
	clearDraft,
	DraftConflictError,
	DraftStorageError,
	DraftValidationError,
	readDraft,
	writeDraft,
} from "./draft-store.ts";

/**
 * Honest ownership signal for destructive routes: the kernel file-lease probe,
 * not an mtime heuristic. Returns a user-facing message when the session is
 * live, or undefined when the op may proceed.
 */
function liveGuardError(bridge: AgentBridge, id: string): string | undefined {
	if (bridge.sessionLeaseHeld(id) === true) {
		return "session is live — an external omp process owns it; stop it first";
	}
	return undefined;
}

async function resolveSessionFile(
	bridge: AgentBridge,
	id: string,
): Promise<{ filePath?: string; handle: SessionHandle | undefined }> {
	const handle = bridge.getSession(id);
	if (handle?.sessionFile) return { filePath: handle.sessionFile, handle };
	try {
		const sessions = await bridge.listSessions({});
		const summary = sessions.find((s) => s.id === id);
		if (summary?.path) return { filePath: summary.path, handle: undefined };
	} catch {
		// listSessions is best-effort — fall through.
	}
	return { filePath: undefined, handle: undefined };
}

export function buildRouter(
	bridge: AgentBridge,
	config: Config,
	runner: RoutinesRunner,
	supervisor: BridgeSupervisor,
	marketplace: MarketplaceService,
	skills: SkillsService,
	agents: AgentsService,
	kb: KbService,
	memory: MemoryService,
	roadmap: RoadmapService,
	opts: { restartServer?: () => RestartServerResponse } = {},
): Hono {
	const app = new Hono();

	app.get("/version", async (c) => {
		const info = getBuildInfo();
		const body = await getUpdateCheck({ currentVersion: info.version });
		return c.json(body);
	});

	app.get("/workspaces", async (c) => {
		const allSessions = await bridge.listSessions({});
		const counts = new Map<string, number>();
		for (const s of allSessions) {
			if (!s.cwd) continue;
			counts.set(s.cwd, (counts.get(s.cwd) ?? 0) + 1);
		}

		// Always include default + extras even if zero sessions.
		const known = new Set<string>([config.defaultCwd, ...config.extraWorkspaces]);
		for (const cwd of counts.keys()) known.add(cwd);

		const workspaces: WorkspaceEntry[] = Array.from(known)
			.map((cwd) => ({
				cwd,
				label: deriveLabel(cwd),
				sessionCount: counts.get(cwd) ?? 0,
			}))
			.sort((a, b) => b.sessionCount - a.sessionCount || a.label.localeCompare(b.label));

		const body: ListWorkspacesResponse = {
			workspaces,
			defaultCwd: config.defaultCwd,
		};
		return c.json(body);
	});

	app.get("/worktrees", async (c) => {
		const cwd = c.req.query("cwd")?.trim() || config.defaultCwd;
		const body: ListWorktreesResponse = listWorktrees(cwd);
		return c.json(body);
	});

	app.get("/sessions", async (c) => {
		const cwd = c.req.query("cwd");
		try {
			const sessions = await bridge.listSessions(cwd ? { cwd } : {});
			const body: ListSessionsResponse = { sessions };
			return c.json(body);
		} catch (err) {
			log.error(`listSessions failed`, err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/sessions", async (c) => {
		let body: CreateSessionRequest;
		try {
			body = (await c.req.json()) as CreateSessionRequest;
		} catch {
			return c.json({ error: "invalid json body" }, 400);
		}

		const cwd = body.cwd?.trim() || config.defaultCwd;

		try {
			const handle = body.resumeFromPath
				? await bridge.resumeSession({
						sessionPath: body.resumeFromPath,
						...(body.external ? { external: true } : {}),
					})
				: await bridge.createSession({
						cwd,
						...(body.model ? { model: body.model } : {}),
						...(body.suppressAutoStart ? { suppressAutoStart: true } : {}),
					});
			if (!body.resumeFromPath) {
				// Fresh session: confirm it actually exists/is retrievable before
				// returning 200. If verification fails, dispose the half-created
				// session and report 502 so callers don't accumulate phantom sessions.
				let verified: SessionHandle | undefined;
				try {
					verified = bridge.getSession(handle.sessionId);
				} catch (err) {
					log.warn(`fresh session verification threw`, { err: String(err) });
					verified = undefined;
				}
				if (!verified) {
					log.error(`fresh session ${handle.sessionId} not retrievable after create`);
					await handle.dispose().catch((err) => log.warn(`cleanup dispose failed`, err));
					return c.json({ error: "session created but not retrievable" }, 502);
				}
			}
			const resp: CreateSessionResponse = {
				sessionId: handle.sessionId,
				sessionFile: handle.sessionFile,
				cwd: handle.cwd,
			};
			// Soft guard (not a hard refusal): flag sessions starting in the primary
			// checkout — dev work belongs in a worktree. Skip when the repo has no
			// worktrees at all (nothing to run prod/dev separately from).
			try {
				const { root, worktrees } = listWorktrees(handle.cwd);
				if (root && worktrees.length > 1 && isPrimaryCheckout(handle.cwd, root)) {
					resp.warning = primaryCheckoutWarning(root);
				}
			} catch (err) {
				log.warn(`worktree guard failed`, { err: String(err) });
			}
			auditEvent({
				action: body.resumeFromPath ? "session.resumed" : "session.created",
				path: "/api/sessions",
				detail: `session:${handle.sessionId}`,
			});
			return c.json(resp);
		} catch (err) {
			if (err instanceof SessionLiveError) {
				return c.json({ error: err.message, code: err.code }, 409);
			}
			log.error(`createSession failed`, err);
			return c.json({ error: (err as Error)?.message ?? String(err) }, 500);
		}
	});

	app.post("/sessions/:id/abort", async (c) => {
		const id = c.req.param("id");
		const handle = bridge.getSession(id);
		if (!handle) return c.json({ error: "session not found" }, 404);
		if (handle.isResumed) return c.json({ error: "session owned by an external omp process — read-only" }, 409);
		try {
			await handle.abort();
			return c.json({ ok: true });
		} catch (err) {
			log.error(`abort failed`, err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/sessions/:id/compact", async (c) => {
		const id = c.req.param("id");
		const handle = bridge.getSession(id);
		if (!handle) return c.json({ error: "session not found" }, 404);
		if (handle.isResumed) return c.json({ error: "session owned by an external omp process — read-only" }, 409);
		// Body is optional — accept missing/empty JSON without bouncing.
		let body: { focus?: string } = {};
		try {
			const raw = await c.req.text();
			if (raw.trim().length > 0) body = JSON.parse(raw) as { focus?: string };
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		try {
			await handle.compact(body.focus);
			return c.json({ ok: true });
		} catch (err) {
			log.error(`compact failed`, err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.patch("/sessions/:id", async (c) => {
		const id = c.req.param("id");
		const handle = bridge.getSession(id);
		if (!handle) return c.json({ error: "session not found or not active" }, 404);
		let body: { name?: string; model?: { provider?: unknown; id?: unknown } };
		try {
			body = (await c.req.json()) as { name?: string; model?: { provider?: unknown; id?: unknown } };
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		try {
			if (typeof body.name === "string") {
				const trimmed = body.name.trim();
				if (handle.isResumed) {
					const filePath = handle.sessionFile;
					if (!filePath) return c.json({ error: "session file not found" }, 404);
					const guard = liveGuardError(bridge, id);
					if (guard) return c.json({ error: guard, code: "session-live" }, 409);
					try {
						rewriteSessionTitle(filePath, trimmed);
					} catch (err) {
						return c.json({ error: String(err) }, 500);
					}
					handle.emitSessionUpdated();
				} else {
					await handle.setName(trimmed);
				}
			}
			if (body.model && typeof body.model === "object") {
				if (handle.isResumed) {
					return c.json({ error: "session is read-only (owned by an external omp process)" }, 409);
				}
				const provider = typeof body.model.provider === "string" ? body.model.provider : "";
				const modelId = typeof body.model.id === "string" ? body.model.id : "";
				if (!provider || !modelId) {
					return c.json({ error: "model requires provider and id strings" }, 400);
				}
				await handle.setModel({ provider, id: modelId });
			}
			return c.json({ ok: true, sessionId: id });
		} catch (err) {
			log.error(`patch session failed`, err);
			return c.json({ error: String((err as Error).message ?? err) }, 500);
		}
	});

	app.get("/models", async (c) => {
		const sessionId = c.req.query("sessionId");
		try {
			const opts: { sessionId?: string } = {};
			if (sessionId) opts.sessionId = sessionId;
			const models = await bridge.listModels(opts);
			const active = models.find((m) => m.isCurrent);
			const body: ListModelsResponse = {
				models,
				...(active ? { active: { provider: active.provider, id: active.id } } : {}),
			};
			return c.json(body);
		} catch (err) {
			log.error(`listModels failed`, err);
			return c.json({ error: String((err as Error).message ?? err) }, 500);
		}
	});

	app.delete("/sessions/:id", async (c) => {
		const id = c.req.param("id");
		const handle = bridge.getSession(id);
		if (!handle) return c.json({ error: "session not found" }, 404);
		if (handle.isResumed) {
			const filePath = handle.sessionFile;
			if (!filePath) return c.json({ error: "session file not found" }, 404);
			const guard = liveGuardError(bridge, id);
			if (guard) return c.json({ error: guard, code: "session-live" }, 409);
		}
		try {
			await handle.dispose();
		} catch (err) {
			log.error(`dispose failed`, err);
			return c.json({ error: "failed to dispose session" }, 500);
		}
		return c.json({ ok: true });
	});

	app.post("/sessions/:id/archive", async (c) => {
		if (!isLoopbackRequest(c.req.raw)) return c.json({ error: "archive requires loopback" }, 403);
		const id = c.req.param("id");
		const { filePath, handle } = await resolveSessionFile(bridge, id);
		if (!filePath) return c.json({ error: "session not found" }, 404);
		if (!fs.existsSync(filePath)) {
			return c.json({ error: "session file not found" }, 404);
		}
		// Deck-owned active handle — the deck itself holds the lease, so the
		// external-ownership guard must not apply. Anything else (tailer-backed,
		// or not loaded in this deck) — guard it. Mirrors the rename/delete guards.
		const guard = handle && !handle.isResumed ? undefined : liveGuardError(bridge, id);
		if (guard) return c.json({ error: guard, code: "session-live" }, 409);
		const result = archiveSessionFile(filePath);
		if (result.error || !result.archivedTo) {
			log.error(`archive failed for session ${id}`, result.error);
			return c.json({ error: "failed to archive session — see server logs" }, 500);
		}
		if (handle) {
			try {
				await handle.dispose();
			} catch (err) {
				log.error(`dispose after archive failed`, err);
			}
		}
		return c.json({ archivedTo: path.basename(result.archivedTo) });
	});

	/** Honest lease status for one session — used by the watch view's poll. */
	app.get("/sessions/:id/lease", async (c) => {
		const id = c.req.param("id");
		return c.json({ live: bridge.sessionLeaseHeld(id) });
	});

	// ── Opt-in per-session draft persistence ─────────────────────────────
	app.get("/sessions/:id/draft", async (c) => {
		const id = c.req.param("id");
		try {
			const draft = await readDraft(config.draftsRoot, id);
			if (!draft) return c.json({ revision: 0, text: "", images: [] });
			return c.json({ revision: draft.revision, text: draft.text, images: draft.images });
		} catch (err) {
			if (err instanceof DraftValidationError) return c.json({ error: err.message }, 400);
			if (err instanceof DraftStorageError) return c.json({ error: "draft storage unavailable" }, 503);
			log.error("read draft failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.put("/sessions/:id/draft", async (c) => {
		const id = c.req.param("id");
		let body: { text?: unknown; images?: unknown; expectedRevision?: unknown };
		try {
			body = (await c.req.json()) as typeof body;
		} catch {
			return c.json({ error: "invalid json body" }, 400);
		}
		if (!body || typeof body !== "object") return c.json({ error: "invalid json body" }, 400);
		if (typeof body.text !== "string") return c.json({ error: "text must be a string" }, 400);
		if (body.images !== undefined && !Array.isArray(body.images)) {
			return c.json({ error: "images must be an array" }, 400);
		}
		const expectedRevision = body.expectedRevision;
		if (expectedRevision !== undefined && !Number.isInteger(expectedRevision)) {
			return c.json({ error: "expectedRevision must be an integer" }, 400);
		}
		try {
			const newRevision = await writeDraft(
				config.draftsRoot,
				id,
				body.text,
				(body.images ?? []) as unknown[],
				expectedRevision as number | undefined,
			);
			return c.json({ revision: newRevision });
		} catch (err) {
			if (err instanceof DraftConflictError) {
				return c.json(
					{ error: "revision conflict", expected: err.expected, current: err.current },
					409,
				);
			}
			if (err instanceof DraftValidationError) return c.json({ error: err.message }, 400);
			if (err instanceof DraftStorageError) return c.json({ error: "draft storage unavailable" }, 503);
			log.error("write draft failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.delete("/sessions/:id/draft", async (c) => {
		const id = c.req.param("id");
		try {
			await clearDraft(config.draftsRoot, id);
			return c.json({ ok: true });
		} catch (err) {
			if (err instanceof DraftValidationError) return c.json({ error: err.message }, 400);
			if (err instanceof DraftStorageError) return c.json({ error: "draft storage unavailable" }, 503);
			log.error("clear draft failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.route("/", buildTasksRouter());
	app.route("/", buildUploadsRouter({ uploadsRoot: config.uploadsRoot }));
	app.route("/", buildRoutinesRouter(runner));
	app.route("/", buildHooksRouter(runner));
	app.route("/", buildInboxRouter());
	app.route("/", buildUtilityRouter());
	app.route("/", buildSlashCommandsRouter());
	app.route("/", buildFsRouter());
	app.route("/", buildSettingsRouter(bridge, config, opts));
	app.route("/", buildOrientationRouter());
	app.route("/", buildBridgesRouter(supervisor));
	app.route("/", buildMarketplaceRouter(marketplace));
	app.route("/", buildSkillsRouter(skills));
	app.route("/", buildAgentsRouter(agents));
	app.route("/", buildKbRouter(kb));
	app.route("/", buildMemoryRouter(memory));
	app.route("/", buildRoadmapRouter(roadmap));
	app.route("/auth/oauth", buildAuthOAuthRouter());
	app.route("/onboarding", buildOnboardingRouter());
	app.route("/config-check", buildConfigCheckRouter(config));

	return app;
}

function deriveLabel(cwd: string): string {
	if (!cwd) return "(unknown)";
	const parts = cwd.split(/[\\/]/).filter(Boolean);
	return parts[parts.length - 1] ?? cwd;
}
