import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface Config {
	host: string;
	port: number;
	webPort: number;
	defaultCwd: string;
	extraWorkspaces: string[];
	webDist?: string;
	devMode: boolean;
	/** Ms a session may sit without WS subscribers before the reaper disposes it. 0 disables. */
	idleTimeoutMs: number;
	/** Absolute path to the sqlite database file. */
	dbPath: string;
	/** Absolute path to the uploads root (images pasted into task bodies). */
	uploadsRoot: string;
	/** Absolute path to the per-session draft store root. */
	draftsRoot: string;
	/**
	 * Prompt to fire automatically on every NEW session once a WS subscriber
	 * attaches. null/empty disables (the default — a fresh session lands empty).
	 * `/start` (expands to ~/.omp/agent/commands/start.md when present) is the
	 * usual opt-in.
	 */
	autoStartCommand: string | null;
	/**
	 * Single shared credential for the HTTP edge gate (issue #6). When unset,
	 * the gate is off — the server is open like today, and a startup warning
	 * fires when the bind is not loopback. Set this to require a login.
	 */
	authPassword?: string;
}

export function parseInt10(value: string | undefined, fallback: number): number {
	if (!value) return fallback;
	const n = Number.parseInt(value, 10);
	return Number.isFinite(n) ? n : fallback;
}

export function parseAutoStart(value: string | undefined): string | null {
	// Default is OFF on a fresh install: a new session lands on an empty
	// composer waiting for the user's first prompt. Opt-in by setting the env
	// var (typically to `/start` after creating `~/.omp/agent/commands/start.md`).
	if (value === undefined) return null;
	const trimmed = value.trim();
	if (trimmed === "" || trimmed === "0" || trimmed.toLowerCase() === "false") return null;
	return trimmed;
}

export function splitList(value: string | undefined): string[] {
	if (!value) return [];
	return value
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

function resolveWebDist(): string | undefined {
	// Explicit env var is authoritative. An explicit empty value (what the
	// shipped prod/dev containers set) disables dist serving entirely — no
	// fallback to well-known layouts. Only when the var is entirely absent
	// (bare `bun run` in a repo tree) do the legacy cwd-relative candidates apply.
	if (process.env.OMP_DECK_WEB_DIST !== undefined) {
		const explicit = process.env.OMP_DECK_WEB_DIST.trim();
		if (!explicit) return undefined;
		try {
			return fs.statSync(explicit).isDirectory() ? explicit : undefined;
		} catch {
			return undefined;
		}
	}
	const candidates = [
		// Common deployment layouts:
		path.resolve(process.cwd(), "public"),
		path.resolve(process.cwd(), "../web/dist"),
		path.resolve(process.cwd(), "../../apps/web/dist"),
	];
	for (const c of candidates) {
		try {
			if (fs.statSync(c).isDirectory()) return c;
		} catch {
			// not found — try the next candidate
		}
	}
	return undefined;
}

export function loadConfig(): Config {
	const home = os.homedir();
	const defaultCwd = process.env.OMP_DECK_DEFAULT_CWD?.trim() || home;
	const extra = splitList(process.env.OMP_DECK_WORKSPACES);
	const webDist = resolveWebDist();

	const dbPath = path.resolve(
		process.env.OMP_DECK_DB_PATH?.trim() ||
			process.env.OMP_DECK_DB?.trim() ||
			path.join(process.cwd(), "data", "deck.db"),
	);
	const dataDir = path.dirname(dbPath);
	return {
		host: process.env.OMP_DECK_HOST?.trim() || "127.0.0.1",
		port: parseInt10(process.env.OMP_DECK_PORT, 8788),
		webPort: parseInt10(process.env.OMP_DECK_WEB_PORT, 5173),
		defaultCwd: path.resolve(defaultCwd),
		extraWorkspaces: extra.map((p) => path.resolve(p)),
		webDist,
		devMode: process.env.NODE_ENV !== "production",
		// 5 minutes default. Set to 0 to disable reaping (kernels live until SIGINT).
		idleTimeoutMs: parseInt10(process.env.OMP_DECK_IDLE_TIMEOUT_MS, 5 * 60_000),
		dbPath,
		uploadsRoot: path.resolve(
			process.env.OMP_DECK_UPLOADS_ROOT?.trim() || path.join(dataDir, "uploads"),
		),
		draftsRoot: path.resolve(
			process.env.OMP_DECK_DRAFTS_ROOT?.trim() || path.join(dataDir, "drafts"),
		),
		// Disabled by default. Empty/"0"/"false" map to null; any other string
		// is the prompt to fire (typically /start, backed by
		// ~/.omp/agent/commands/start.md).
		autoStartCommand: parseAutoStart(process.env.OMP_DECK_AUTO_START),
		authPassword: process.env.OMP_DECK_AUTH_PASSWORD?.trim() || undefined,
	};
}
