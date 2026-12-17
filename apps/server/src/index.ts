// MUST be first — patches Bun.spawn to redirect python.exe → pythonw.exe on
// Windows so the eval-py kernel doesn't pop a console window. See the file's
// own docblock for the full rationale and shape.
import "./silence-python.ts";
import { loadManagedEnvIntoProcess } from "./env-store.ts";

loadManagedEnvIntoProcess();

import type { Server, ServerWebSocket } from "bun";
import * as fs from "node:fs";
import * as path from "node:path";
import { InProcessAgentBridge } from "./bridge/in-process.ts";
import { RoutinesRunner } from "./routines-runner.ts";
import { closeDb, openDb } from "./db/index.ts";
import { loadConfig } from "./config.ts";
import { logger } from "./log.ts";
import {
	readSessionToken,
	verifySessionToken,
	LoginRateLimiter,
} from "./auth.ts";
import { handleLoginRequest } from "./login.ts";
import { configureAudit, auditEvent } from "./audit.ts";
import { getBuildInfo, getUptimeSecs } from "./build-info.ts";
import {
	gateBlockResponse,
	isLoopbackHost,
	isPublicPath,
	minimalHealthPayload,
} from "./gate.ts";
import {
	mintAgentToken,
	verifyAgentToken,
	verifyInternalToken,
	AGENT_TOKEN_ENV,
} from "./routines/internal-auth.ts";
import { resolveBunExecutable } from "./runtime-bun.ts";
import { primeUpdateCheckOnBoot } from "./update-check.ts";
import { buildRouter } from "./routes.ts";
import { WsHub, type ConnectionData } from "./ws.ts";
import { MarketplaceService } from "./marketplace-service.ts";
import { setTheme } from "@oh-my-pi/pi-coding-agent/ui/theme/service";
import { SkillsService } from "./skills-service.ts";
import { AgentsService } from "./agents-service.ts";
import { startSkillsWatcher } from "./skills-watcher.ts";
import { KbService, resolveKbRoot } from "./kb-service.ts";
import { MemoryService, resolveMemoryRoot } from "./memory-service.ts";
import { RoadmapService, resolveRoadmapPath } from "./roadmap-service.ts";
import { startKbWatcher } from "./kb-watcher.ts";
import { startMemoryWatcher } from "./memory-watcher.ts";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls";
import { KbProtocolHandler } from "./kb-protocol.ts";
import { installStarterSkills } from "./starter-skills.ts";
import { installStarterExtensions } from "./starter-extensions.ts";
import { buildDefaultBridgeSupervisor } from "./bridge-supervisor.ts";
import {
	BrowserNotificationChannel,
	notificationService,
} from "./notifications/index.ts";
import type { RestartServerResponse } from "@omp-deck/protocol";

const log = logger("server");

async function main(): Promise<void> {
	const config = loadConfig();
	log.info(`omp-deck server starting`, {
		host: config.host,
		port: config.port,
		defaultCwd: config.defaultCwd,
		webDist: config.webDist,
		devMode: config.devMode,
	});

	// Tell the maintenance-gate extension (~/.omp/agent/extensions/maintenance-gate)
	// that every session this server spawns IS a deck-managed org root, regardless
	// of session cwd. Without this, the extension stays inactive in deck sessions
	// because cwd rarely has the flat-file org markers (inbox/, tasks/, knowledge/)
	// that the upstream detector looks for. Routine agent subprocesses inherit
	// this env via Bun.spawn defaults, so a single set here covers both surfaces.
	//
	// Honors OMP_DECK_MAINTENANCE_GATE_DISABLED (set via Settings → Orientation):
	// when truthy we don't set the org root, so even an unaltered installed copy
	// of the extension stays inactive. The extension itself also checks the flag.
	const gateDisabledRaw = (process.env.OMP_DECK_MAINTENANCE_GATE_DISABLED ?? "").trim().toLowerCase();
	const gateDisabled = ["1", "true", "yes", "on"].includes(gateDisabledRaw);
	if (!process.env.OMP_DECK_ORG_ROOT && !gateDisabled) {
		process.env.OMP_DECK_ORG_ROOT = resolveKbRoot();
	}

	// Register the deck's `kb://` URI handler on the SDK's process-global
	// router so `read kb://system/foo.md` resolves the same way the user's
	// configured KB root (OMP_DECK_KB_ROOT or ~/kb) is served over REST.
	// MUST run before the first `createAgentSession` — the router is a
	// process singleton consulted by the `read` tool on every call.
	InternalUrlRouter.instance().register(new KbProtocolHandler());

	openDb({ path: config.dbPath });

	// Initialize the SDK's theme service so tools that reference symbols
	// (e.g. ask -> `currentTheme().symbols.symbol("status.success")`) don't
	// throw when invoked from the deck. `dark` is a built-in theme JSON so
	// no filesystem touch. Without this the `ask` tool fails at the first
	// call, even though the deck UI doesn't render any SDK glyphs.
	try {
		await setTheme("dark");
	} catch (err) {
		log.warn(`SDK theme init failed; ask tool labels may not render`, err);
	}
	// Sync bundled starter skills into ~/.omp/agent/skills/ before the watcher
	// spins up. Idempotent — never overwrites a user-edited target — so this
	// is safe on every boot. Disable with OMP_DECK_INSTALL_STARTER_SKILLS=0.
	await installStarterSkills();
	await installStarterExtensions();

	// Register the default browser notification channel. It broadcasts a
	// `notification` ServerFrame to every connected web client. Future channels
	// (telegram, email, push) self-register here without engine changes.
	notificationService.register(new BrowserNotificationChannel());


	const bridge = new InProcessAgentBridge({
		idleTimeoutMs: config.idleTimeoutMs,
		autoStartCommand: config.autoStartCommand,
	});
	const routinesRunner = new RoutinesRunner();
	routinesRunner.start();
	let server: Server<ConnectionData>;
	const supervisor = buildDefaultBridgeSupervisor();
	// Capture the promise so safeShutdown can await it before shutting the
	// supervisor down — otherwise a slow autoStart could spawn a bridge after
	// shutdown has begun and leave it untracked (a leaked process).
	const autoStartDone = supervisor.autoStart().catch((err) => { log.error("bridge auto-start failed", err); });
	const marketplaceService = new MarketplaceService();
	const skillsService = new SkillsService(config, marketplaceService);
	const agentsService = new AgentsService(config);
	const kbService = new KbService({ root: resolveKbRoot() });
	const memoryService = new MemoryService({ root: resolveMemoryRoot() });
	const roadmapService = new RoadmapService({ absolutePath: resolveRoadmapPath() });
	const router = buildRouter(
		bridge,
		config,
		routinesRunner,
		supervisor,
		marketplaceService,
		skillsService,
		agentsService,
		kbService,
		memoryService,
		roadmapService,
		{ restartServer: () => scheduleRestart(server) },
	);
	const skillsWatcherDispose = startSkillsWatcher(config);
	const kbWatcherDispose = startKbWatcher(kbService);
	const memoryWatcherDispose = startMemoryWatcher(memoryService);
	const ws = new WsHub(bridge);

	// Self-signed TLS, prod only — the same CA the browser trusts via
	// /usr/local/share/ca-certificates (see the vite.config.ts comment).
	// In dev (OMP_DECK_DEV=1) the ssl dir is deliberately ignored so the page
	// is plain HTTP and the direct WS target stays ws://. The server never
	// falls back to the landing page when certs are absent — it serves plain
	// HTTP, matching the vite fallback.
	const DEV = process.env.OMP_DECK_DEV === "1";
	const sslDir = path.resolve(__dirname, "..", "..", "web", "ssl");
	let tlsOpts: { cert: string; key: string } | undefined;
	if (!DEV) {
		try {
			const certPath = path.join(sslDir, "server.pem");
			const keyPath = path.join(sslDir, "server-key.pem");
			if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
				tlsOpts = {
					cert: fs.readFileSync(certPath, "utf8"),
					key: fs.readFileSync(keyPath, "utf8"),
				};
			}
		} catch (err) {
			log.warn(`ssl dir unreadable — serving plain HTTP`, err);
		}
	}


	// HTTP edge gate (issue #6, Option A). When OMP_DECK_AUTH_PASSWORD is
	// set, every path requires a signed session cookie — /api, /ws,
	// /uploads — and the landing/static path 303-redirects to the login form.
	// Unset = gate off (current behavior); a warning is logged below when the
	// bind is not loopback.
	//
	// Internal bypass (agent access): the deck's own in-process callers —
	// the agent (whose bash/hooks run under the deck) and the routine runner's
	// http step — are handed HMAC tokens and may hit /api/* without a
	// session cookie. /ws and /uploads stay session-cookie-only; the agent
	// token is never logged, never echoed, never returned.
	const authEnabled = !!config.authPassword;
	const dataDir = path.dirname(config.dbPath);
	configureAudit(dataDir);
	const loopback = isLoopbackHost(config.host);
	if (!authEnabled && !loopback) {
		log.warn(
			`OMP_DECK_HOST=${config.host} WITHOUT OMP_DECK_AUTH_PASSWORD — server is reachable beyond loopback with no login gate. Set OMP_DECK_AUTH_PASSWORD or bind 127.0.0.1.`,
		);
	} else if (authEnabled && !loopback) {
		log.info(`auth gate ENABLED — serving on ${config.host}:${config.port}`);
	}
	// Hand the agent (in-process — same Bun process) its internal token so it
	// can hit the deck's own REST API without a session cookie. Boot-scoped,
	// never logged, never returned — an in-process bypass, not user auth.
	process.env[AGENT_TOKEN_ENV] = mintAgentToken();

	const loginLimiter = new LoginRateLimiter(5, 5 * 60_000, 5 * 60_000);
	function audit(event: { action: string; path?: string; detail?: string }): void {
		auditEvent(event);
	}
	function isAuthorized(req: Request, pathname: string): boolean {
		if (!authEnabled) return true;
		const token = readSessionToken(req.headers.get("cookie"));
		if (token && verifySessionToken(token, config.authPassword as string)) return true;
		// Internal bypass: the agent and the routine runner's http step are in-
		// process callers and hit /api/* with their own HMAC token. /ws and
		// /uploads stay session-cookie-only; public paths are handled before
		// the gate, so this only sees non-public paths.
		if (pathname.startsWith("/api/")) {
			if (verifyAgentToken(req).ok) return true;
			if (verifyInternalToken(req).ok) return true;
		}
		return false;
	}
	async function handleLogin(req: Request): Promise<Response> {
		return handleLoginRequest(req, {
			expectedPassword: config.authPassword as string,
			limiter: loginLimiter,
			secureCookies: !!tlsOpts,
			audit,
		});
	}

	server = Bun.serve<ConnectionData>({
		hostname: config.host,
		port: config.port,
		tls: tlsOpts,
		async fetch(req, srv) {
			const url = new URL(req.url);

			// Public paths come BEFORE the gate. /api/health is a minimal probe
			// (no paths, pids, or build identity); /login is the sign-in page and
			// only exists when the gate is ON. Everything else requires a session.
			const publicPath = isPublicPath(url.pathname, authEnabled);
			if (publicPath === "health") {
				const info = getBuildInfo();
				return new Response(JSON.stringify(minimalHealthPayload(info, getUptimeSecs())), {
					status: 200,
					headers: { "content-type": "application/json", "cache-control": "no-store" },
				});
			}
			if (publicPath === "login") {
				return await handleLogin(req);
			}

			// Gate (issue #6, Option A): require a signed session cookie — or,
			// for /api paths, an internal agent/routine-runner token — before
			// anything else. Landing/static 303 → /login; /api returns JSON 401;
			// /uploads 404 (no path leak); /ws returns 401 so the WebSocket
			// handshake never completes.
			const denied = gateBlockResponse(url.pathname, isAuthorized(req, url.pathname));
			if (denied) return denied;

			if (url.pathname === "/ws") {
				const data = ws.createConnectionData();
				const upgraded = srv.upgrade(req, { data });
				if (upgraded) return undefined;
				return new Response("WebSocket upgrade failed", { status: 400 });
			}

			if (url.pathname.startsWith("/api/")) {
				const trimmed = new URL(req.url);
				trimmed.pathname = url.pathname.slice(4) || "/";
				return router.fetch(new Request(trimmed.toString(), req));
			}

			// Pasted-image uploads. The uploads route returns URLs rooted at
			// `/uploads/...` so they work for both browser <img src> and agent-
			// written markdown. Stream the file straight off disk; reject path
			// traversal the same way the SPA static handler does.
			if (url.pathname.startsWith("/uploads/")) {
				return serveUpload(req, config.uploadsRoot);
			}

			// Serve built web assets if a dist directory is available; otherwise
			// fall back to the landing stub. Vite dev server proxies through us
			// for /api and /ws, so its own routes never reach this branch.
			if (config.webDist) {
				return serveStatic(req, config.webDist);
			}

			if (url.pathname === "/" || url.pathname === "/index.html") {
				// Derive the Vite dev server URL from the request's Host header
				// so LAN users see the correct address instead of 127.0.0.1.
				const host = req.headers.get("host") ?? "127.0.0.1";
				// Strip any port the Host carries, then append the Vite web port —
				// otherwise a bare hostname (e.g. a Tailscale name) produces a
				// portless URL. IPv6 literals keep their brackets.
				const bare = host.replace(/:\d+$/, "");
				const viteUrl = `${tlsOpts ? "https" : "http"}://${bare}:${config.webPort}`;
				return new Response(LANDING_HTML_TEMPLATE(viteUrl), {
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			}

			return new Response("not found", { status: 404 });
		},
		websocket: {
			open(socket: ServerWebSocket<ConnectionData>) {
				ws.onOpen(socket);
			},
			async message(socket: ServerWebSocket<ConnectionData>, raw) {
				await ws.onMessage(socket, raw as string | Buffer);
			},
			close(socket: ServerWebSocket<ConnectionData>) {
				ws.onClose(socket);
			},
			perMessageDeflate: false,
		},
	});

	log.info(`listening on ${tlsOpts ? "https" : "http"}://${server.hostname}:${server.port}`);

	// Background: prime the npm registry update check cache so the
	// /api/version route returns a real answer on first call. Fire-and-
	// forget; failures are logged and ignored.
	primeUpdateCheckOnBoot();

	let shuttingDown = false;
	async function safeShutdown(reason: string): Promise<void> {
		if (shuttingDown) return;
		shuttingDown = true;
		log.info(`shutdown via ${reason}`);
		try {
			routinesRunner.dispose();
		} catch (err) {
			log.error(`runner dispose threw`, err);
		}
		try {
			skillsWatcherDispose();
		} catch (err) {
			log.error(`skills watcher dispose threw`, err);
		}
		try {
			kbWatcherDispose();
		} catch (err) {
			log.error(`kb watcher dispose threw`, err);
		}
		try {
			memoryWatcherDispose();
		} catch (err) {
			log.error(`memory watcher dispose threw`, err);
		}
		try {
			await autoStartDone; // settle in-flight auto-start before stopping
		} catch {
			// autoStartDone never rejects (it carries its own catch).
		}
		try {
			await supervisor.shutdown();
		} catch (err) {
			log.error(`bridge supervisor shutdown threw`, err);
		}
		try {
			await bridge.dispose();
		} catch (err) {
			log.error(`bridge dispose threw`, err);
		}
		try {
			closeDb();
		} catch (err) {
			log.error(`db close threw`, err);
		}
	}

	process.once("SIGINT", () => {
		void safeShutdown("SIGINT").then(() => {
			server.stop(true);
			process.exit(0);
		});
	});
	process.once("SIGTERM", () => {
		void safeShutdown("SIGTERM").then(() => {
			server.stop(true);
			process.exit(0);
		});
	});
	// Last-resort safety net for non-signal exit paths (Bun crash, unhandled
	// rejection escalated to abort, etc). beforeExit fires when the loop drains.
	process.on("beforeExit", () => {
		void safeShutdown("beforeExit");
	});
}

function scheduleRestart(server: Server<ConnectionData>): RestartServerResponse {
	// `process.execPath` directly here would suffer the same staleness issue
	// as the bridge supervisor (issue #6 — user's bun moves between deck
	// start and restart). Route through the shared resolver which falls back
	// to a PATH lookup if the captured execPath is gone.
	const cmd = [resolveBunExecutable(), ...process.argv.slice(1)];
	const cwd = process.cwd();
	setTimeout(() => {
		log.info(`restart requested`, { cmd });
		try {
			server.stop(true);
		} catch (err) {
			log.warn(`server stop before restart failed`, err);
		}
		const env = Object.fromEntries(
			Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
		);
		const child = Bun.spawn({
			cmd,
			cwd,
			env,
			stdin: "ignore",
			stdout: "inherit",
			stderr: "inherit",
			detached: true,
		});
		child.unref();
		setTimeout(() => process.exit(0), 80);
	}, 100);
	return { ok: true, message: "Restart scheduled" };
}

const escapeHtml = (s: string) =>
	s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const LANDING_HTML_TEMPLATE = (viteUrl: string) => {
	const safeUrl = escapeHtml(viteUrl);
	return `<!doctype html>
<html><head><meta charset="utf-8"><title>omp-deck server</title>
<style>body{font-family:system-ui;max-width:48em;margin:4em auto;padding:0 1em;color:#e6edf3;background:#0d1117}code{background:#161b22;padding:.1em .4em;border-radius:.3em}a{color:#58a6ff}</style>
</head><body>
<h1>omp-deck server</h1>
<p>Backend is running. The browser UI is served by the <code>@omp-deck/web</code> Vite dev server: <a href="${safeUrl}">${safeUrl}</a>.</p>
<p>API base: <code>/api</code> &nbsp;&nbsp; WebSocket: <code>/ws</code></p>
</body></html>`;
};

main().catch((err) => {
	log.error(`fatal`, err);
	process.exit(1);
});

async function serveStatic(req: Request, root: string): Promise<Response> {
	const url = new URL(req.url);
	let rel = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
	if (rel === "" || rel === "index.html") rel = "index.html";

	// Reject path traversal.
	if (rel.includes("..")) return new Response("forbidden", { status: 403 });

	const full = path.join(root, rel);
	const resolved = path.resolve(full);
	const rootResolved = path.resolve(root);
	if (!resolved.startsWith(rootResolved)) {
		return new Response("forbidden", { status: 403 });
	}

	const direct = Bun.file(resolved);
	if (await direct.exists()) {
		return new Response(direct);
	}

	// SPA fallback — serve index.html so client-side routing works.
	const index = Bun.file(path.join(rootResolved, "index.html"));
	if (await index.exists()) {
		return new Response(index, { headers: { "content-type": "text/html; charset=utf-8" } });
	}
	return new Response("not found", { status: 404 });
}

/**
 * Serve a file from the uploads root. URL prefix `/uploads/` strips before
 * resolving, so `/uploads/2026/05/abc.png` maps to `<uploadsRoot>/2026/05/abc.png`.
 * No SPA fallback — a 404 here means the URL is bad.
 *
 * Path-traversal protection mirrors `serveStatic`: any `..` in the relative
 * path is rejected outright, and the resolved absolute path must remain
 * inside `uploadsRoot`.
 */
async function serveUpload(req: Request, root: string): Promise<Response> {
	const url = new URL(req.url);
	const rel = decodeURIComponent(url.pathname.replace(/^\/+uploads\/+/, ""));
	if (!rel || rel.includes("..")) return new Response("forbidden", { status: 403 });

	const resolved = path.resolve(path.join(root, rel));
	const rootResolved = path.resolve(root);
	if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
		return new Response("forbidden", { status: 403 });
	}

	const file = Bun.file(resolved);
	if (await file.exists()) {
		// Long-lived caching is safe because the on-disk filename is content-
		// addressed (sha256 prefix). If the bytes change, the URL changes.
		return new Response(file, {
			headers: { "cache-control": "public, max-age=31536000, immutable" },
		});
	}
	return new Response("not found", { status: 404 });
}
