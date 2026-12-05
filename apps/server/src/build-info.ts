/**
 * Resolves identifying metadata about the running deck server. Exposed via
 * `/api/health` and broadcast on every WS heartbeat so the web client can
 * detect restarts and surface the running version in the connection
 * indicator.
 *
 * Resolution order for `buildSha`:
 *   1. `OMP_DECK_BUILD_SHA` env var (set by CI / docker image)
 *   2. `apps/server/.buildinfo` file (`{ "sha": "...", "version": "..." }`)
 *   3. `git rev-parse HEAD` from the repo root (dev fallback)
 *   4. `null` (no git, no env, no .buildinfo)
 *
 * Cached at module load. A new process is required to refresh — which is the
 * whole point: a new value tells clients "this is a different server."
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import packageJson from "../package.json" with { type: "json" };

export interface BuildInfo {
	/** Process start time. New each boot. */
	readonly serverStartedAt: string;
	/** Process pid. */
	readonly pid: number;
	/** `package.json` version field. */
	readonly version: string;
	/** Build commit SHA, or null if unresolvable. */
	readonly buildSha: string | null;
	/** Tag or short-commit ref for the build (e.g. "v0.6.1" or "be2b07e"), or null. */
	readonly buildRef: string | null;
	/** `@oh-my-pi/pi-coding-agent` ("omp") SDK version in use. */
	readonly ompVersion: string;
}

function resolveBuildSha(): string | null {
	const envSha = process.env.OMP_DECK_BUILD_SHA?.trim();
	if (envSha) return envSha;

	const here = path.dirname(fileURLToPath(import.meta.url));
	const buildInfoPath = path.join(here, "..", ".buildinfo");
	try {
		if (fs.existsSync(buildInfoPath)) {
			const parsed = JSON.parse(fs.readFileSync(buildInfoPath, "utf-8")) as {
				sha?: unknown;
			};
			if (typeof parsed.sha === "string" && parsed.sha.length > 0) {
				return parsed.sha;
			}
		}
	} catch {
		// fall through — .buildinfo unreadable, try git
	}

	// Git fallback (synchronous, runs once at boot). Bun.spawnSync keeps us off
	// node:child_process and avoids the Windows quoting traps that plague
	// `cmd /c git ...`. Repo root is two levels up from apps/server/src.
	try {
		const repoRoot = path.resolve(here, "..", "..", "..");
		const proc = Bun.spawnSync({
			cmd: ["git", "rev-parse", "HEAD"],
			cwd: repoRoot,
			stdout: "pipe",
			stderr: "pipe",
		});
		if (proc.exitCode === 0) {
			const sha = new TextDecoder().decode(proc.stdout).trim();
			if (/^[a-f0-9]{40}$/i.test(sha)) return sha;
		}
	} catch {
		// git not on PATH or not a repo — accept null
	}

	return null;
}

function resolveBuildRef(): string | null {
	// Best-effort "the running omp-deck version" for display: a tag when one
	// exists, otherwise the short commit. `--always` falls back to the short
	// SHA when no tag matches; `--abbrev=7` keeps the pill compact.
	try {
		const here = path.dirname(fileURLToPath(import.meta.url));
		const repoRoot = path.resolve(here, "..", "..", "..");
		const proc = Bun.spawnSync({
			cmd: ["git", "describe", "--tags", "--abbrev=7", "--always"],
			cwd: repoRoot,
			stdout: "pipe",
			stderr: "pipe",
		});
		if (proc.exitCode === 0) {
			const ref = new TextDecoder().decode(proc.stdout).trim();
			if (ref) return ref;
		}
	} catch {
		// git not on PATH or not a repo — accept null
	}
	return null;
}

function resolveOmpVersion(): string {
	// The SDK version is not re-exported as a deck constant, so read the SDK's
	// own package.json by walking up to the nearest node_modules — the same
	// strategy build-info already uses for .buildinfo, no import-time side
	// effects (keeps unit tests light).
	const here = path.dirname(fileURLToPath(import.meta.url));
	let dir = here;
	for (let depth = 0; depth < 8; depth++) {
		try {
			const pkgPath = path.join(dir, "node_modules", "@oh-my-pi", "pi-coding-agent", "package.json");
			const pkg: unknown = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
			if (pkg && typeof pkg === "object" && "version" in pkg && typeof pkg.version === "string" && pkg.version.length > 0) return pkg.version;
		} catch {
			// no node_modules here — keep walking up
		}
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return "0.0.0";
}

const SERVER_STARTED_AT = new Date().toISOString();
const SERVER_STARTED_MS = Date.now();
const VERSION = (packageJson as { version?: string }).version ?? "0.0.0";
const BUILD_SHA = resolveBuildSha();
const BUILD_REF = resolveBuildRef();
const OMP_VERSION = resolveOmpVersion();

/** Snapshot the build/identity info. Stable across the process lifetime. */
export function getBuildInfo(): BuildInfo {
	return {
		serverStartedAt: SERVER_STARTED_AT,
		pid: process.pid,
		version: VERSION,
		buildSha: BUILD_SHA,
		buildRef: BUILD_REF,
		ompVersion: OMP_VERSION,
	};
}

/** Whole-seconds uptime since process boot. Computed fresh on each call. */
export function getUptimeSecs(): number {
	return Math.floor((Date.now() - SERVER_STARTED_MS) / 1000);
}
