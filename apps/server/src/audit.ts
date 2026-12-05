import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Minimal audit sink — mirrors env-store.ts's appendEnvAudit pattern.
 * Writes one JSONL line per event, mode 0o600, to <dataDir>/session-audit.log.
 * Never logs passwords, tokens, raw cookies, or credential material.
 */
export interface AuditEvent {
	action: string;
	detail?: string;
	path?: string;
}

/**
 * Module-level sink configured once at startup via `configureAudit`. Every
 * handler (routes, ws) calls `auditEvent` — an unconfigured sink is a no-op
 * so tests and early startup paths never throw.
 */
let configuredDir: string | undefined;

/** Configure the module sink once at startup. Unconfigured = no-op. */
export function configureAudit(dir: string): void {
	configuredDir = dir;
}

/** Retention trim runs at most once per interval — bounded I/O, no per-event rewrite. */
const TRIM_INTERVAL_MS = 60 * 1000;

let lastTrimAt = 0;

export function auditEvent(event: AuditEvent): void {
	if (!configuredDir) return;
	appendAudit(event, configuredDir);
	// Refresh retention on write (throttled), not only on successful login,
	// so the log stays bounded during heavy activity between logins.
	const now = Date.now();
	if (now - lastTrimAt >= TRIM_INTERVAL_MS) {
		lastTrimAt = now;
		trimAuditLog(configuredDir);
	}
}

export function appendAudit(event: AuditEvent, dataDir: string): void {
	try {
		const line = JSON.stringify({
			ts: new Date().toISOString(),
			action: event.action,
			path: event.path ?? "",
			detail: event.detail ?? "",
		});
		const file = path.join(dataDir, "session-audit.log");
		fs.mkdirSync(dataDir, { recursive: true });
		fs.appendFileSync(file, line + "\n", { mode: 0o600 });
		// Tighten mode on pre-existing files (appendFileSync mode applies only at creation).
		try {
			const mode = fs.statSync(file).mode & 0o777;
			if (mode !== 0o600) fs.chmodSync(file, 0o600);
		} catch { /* best-effort */ }
	} catch (err) {
		// Best-effort: audit must never break the request path.
		console.warn("[audit] failed to append session-audit.log:", err);
	}
}

export const AUDIT_RETENTION_BYTES = 10 * 1024 * 1024; // 10 MiB — trim above this

export function trimAuditLog(dataDir: string, capBytes: number = AUDIT_RETENTION_BYTES): void {
	try {
		const file = path.join(dataDir, "session-audit.log");
		const stat = fs.statSync(file);
		if (stat.size <= capBytes) return;
		const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim().length > 0);
		let kept: string[] = [];
		let size = 0;
		for (let i = lines.length - 1; i >= 0; i--) {
			const line = lines[i];
			if (!line) continue;
			if (size + line.length + 1 > capBytes) break;
			kept.push(line);
			size += line.length + 1;
		}
		fs.writeFileSync(file, kept.reverse().join("\n") + "\n", { mode: 0o600 });
	} catch {
		// missing file / unreadable — leave as-is
	}
}
