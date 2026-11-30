import { normalizePath } from "@/lib/workspace-list";

function keyFor(cwd: string): string {
	return `omp-deck:workspace-label:${normalizePath(cwd)}`;
}

/** Custom display label for a workspace, stored per-browser in localStorage. */
export function getLabel(cwd: string): string | null {
	if (typeof localStorage === "undefined") return null;
	try {
		return localStorage.getItem(keyFor(cwd));
	} catch {
		return null;
	}
}

/**
 * Persist a custom display label for a workspace. An empty/whitespace label
 * removes the key, restoring the derived (last-segment) name.
 */
export function setLabel(cwd: string, label: string): void {
	if (typeof localStorage === "undefined") return;
	try {
		const key = keyFor(cwd);
		const trimmed = label.trim();
		if (trimmed) {
			localStorage.setItem(key, trimmed);
		} else {
			localStorage.removeItem(key);
		}
	} catch {
		/* localStorage can throw (quota, privacy mode) — ignore */
	}
}
