import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
	return twMerge(clsx(inputs));
}

export function formatBytes(n: number): string {
	if (!Number.isFinite(n) || n <= 0) return "0 B";
	const units = ["B", "KB", "MB", "GB"];
	const i = Math.min(units.length - 1, Math.floor(Math.log10(n) / 3));
	return `${(n / 1000 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatTokens(n: number): string {
	if (!Number.isFinite(n)) return "0";
	if (n < 1000) return `${n}`;
	if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
	return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatCost(n: number): string {
	if (!Number.isFinite(n) || n === 0) return "$0";
	if (n < 0.01) return `$${n.toFixed(4)}`;
	if (n < 1) return `$${n.toFixed(3)}`;
	return `$${n.toFixed(2)}`;
}

export function formatDurationMs(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return "—";
	if (ms < 1000) return `${ms}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const m = Math.floor(ms / 60_000);
	const s = Math.round((ms % 60_000) / 1000);
	return `${m}m ${s}s`;
}

export function shortPath(p: string | undefined, max = 64): string {
	if (!p) return "";
	if (p.length <= max) return p;
	const parts = p.split(/[\\/]/);
	if (parts.length <= 2) return p.slice(-max);
	return `…/${parts.slice(-2).join("/")}`;
}

export function truncate(text: string, max: number): string {
	if (!text || text.length <= max) return text ?? "";
	return `${text.slice(0, max - 1)}…`;
}
/** Join path segments with POSIX-ish semantics: empty and `.` segments are
 * skipped, `..` pops the previous segment (no-op at root), duplicate slashes
 * are collapsed. Absolute when any part is absolute. Not byte-identical with
 * `path.posix.join` for mixed relative/absolute joins. POSIX-only: backslashes
 * are not treated as separators (callers must pre-normalize via normalizePath).
 * Used for filesystem paths in the browser (the `path` module is not importable
 * there). */
export function joinPosixPath(...parts: (string | undefined | null)[]): string {
	const absolute = parts.some((p) => typeof p === "string" && p.startsWith("/"));
	const segments: string[] = [];
	for (const part of parts) {
		if (!part) continue;
		for (const segment of String(part).split("/")) {
			if (segment === "" || segment === ".") continue;
			if (segment === "..") {
				segments.pop();
				continue;
			}
			segments.push(segment);
		}
	}
	const joined = segments.join("/");
	return (absolute ? "/" : "") + joined;
}

/** UUID-ish id; falls back to Math.random in insecure contexts where crypto.randomUUID is absent. */
export function randomId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
		const r = (Math.random() * 16) | 0;
		const v = c === "x" ? r : (r & 0x3) | 0x8;
		return v.toString(16);
	});
}
