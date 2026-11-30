import type { WorkspaceEntry } from "@omp-deck/protocol";

export function normalizePath(p: string): string {
	const s = p.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
	if (s === "/" || /^[A-Za-z]:\/$/.test(s)) return s;
	return s.replace(/\/$/, "");
}

export function parseWorkspaces(raw: string | undefined): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const part of (raw ?? "").split(",")) {
		const p = normalizePath(part);
		if (p && !seen.has(p)) { seen.add(p); out.push(p); }
	}
	return out;
}

export function addWorkspace(raw: string | undefined, path: string): string {
	const p = normalizePath(path);
	if (!p || p.includes(",")) throw new Error("invalid workspace path");
	return parseWorkspaces([...parseWorkspaces(raw), p].join(",")).join(",");
}

export function removeWorkspace(raw: string | undefined, path: string): string {
	const p = normalizePath(path);
	return parseWorkspaces(raw).filter((x) => x !== p).join(",");
}

export interface ClassifiedWorkspaces {
	default: WorkspaceEntry[];
	pinned: WorkspaceEntry[];
	recent: WorkspaceEntry[];
}

export function classifyWorkspaces(
	entries: WorkspaceEntry[],
	defaultCwd: string,
	pinnedRaw: string | undefined
): ClassifiedWorkspaces {
	const defaultNorm = normalizePath(defaultCwd);
	const pinnedList = parseWorkspaces(pinnedRaw);
	const pinnedSet = new Set(pinnedList);

	const byPath = new Map<string, WorkspaceEntry>();
	for (const e of entries) {
		const p = normalizePath(e.cwd);
		if (!p || byPath.has(p)) continue;
		byPath.set(p, { ...e, cwd: p });
	}

	const defaultOut: WorkspaceEntry[] = [];
	const recentOut: WorkspaceEntry[] = [];
	for (const [p, e] of byPath) {
		if (p === defaultNorm) defaultOut.push(e);
		else if (!pinnedSet.has(p)) recentOut.push(e);
	}

	const pinnedOut: WorkspaceEntry[] = [];
	for (const p of pinnedList) {
		if (p === defaultNorm) continue; // default wins over pinned
		const existing = byPath.get(p);
		pinnedOut.push(existing ?? { cwd: p, label: "", sessionCount: 0 });
	}

	return { default: defaultOut, pinned: pinnedOut, recent: recentOut };
}
