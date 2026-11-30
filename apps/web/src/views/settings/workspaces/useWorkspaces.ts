import { useCallback, useEffect, useState } from "react";

import type { EnvEntry, EnvValueSource, WorkspaceEntry } from "@omp-deck/protocol";

import { api } from "@/lib/api";
import { settingsApi } from "@/lib/settings-api";
import { useStore } from "@/lib/store";
import {
	addWorkspace,
	classifyWorkspaces,
	normalizePath,
	parseWorkspaces,
	removeWorkspace,
} from "@/lib/workspace-list";

const WORKSPACES_KEY = "OMP_DECK_WORKSPACES";
const DEFAULT_CWD_KEY = "OMP_DECK_DEFAULT_CWD";

interface Groups {
	default: WorkspaceEntry | null;
	pinned: WorkspaceEntry[];
	recent: WorkspaceEntry[];
}

interface EnvSource {
	workspaces: EnvValueSource;
	defaultCwd: EnvValueSource;
}

// Both keys are non-sensitive, so `masked` is the raw value — but the server
// uses the string "unset" as the masked placeholder for empty values, so gate
// on `isSet` before trusting it.
function rawValue(entry: EnvEntry | undefined): string {
	return entry?.isSet ? entry.masked : "";
}

function assertPath(raw: string): string {
	const p = normalizePath(raw);
	if (!p || p.includes(",")) {
		throw new Error(`Invalid workspace path: ${raw}`);
	}
	return p;
}

/** Re-read the CURRENT env. Never write from stale client state. Also rejects
 * up front when either key is set in the launching shell (read-only). */
async function readCurrentEnv(): Promise<{
	source: EnvSource;
	workspacesValue: string;
	defaultCwdValue: string;
}> {
	const envResp = await settingsApi.listEnv();
	const wsEntry = envResp.entries.find((e) => e.key === WORKSPACES_KEY);
	const defaultEntry = envResp.entries.find((e) => e.key === DEFAULT_CWD_KEY);
	const source: EnvSource = {
		workspaces: wsEntry?.source ?? "unset",
		defaultCwd: defaultEntry?.source ?? "unset",
	};
	if (source.workspaces === "process-env" || source.defaultCwd === "process-env") {
		throw new Error("Set in the launching shell; changes here won't take effect.");
	}
	return {
		source,
		workspacesValue: rawValue(wsEntry),
		defaultCwdValue: rawValue(defaultEntry),
	};
}

async function patchEnv(updates: Record<string, string | null>, action: string): Promise<void> {
	try {
		await settingsApi.patchEnv(updates);
	} catch (e) {
		throw new Error(`Failed to ${action}: ${e instanceof Error ? e.message : String(e)}`);
	}
}

export function useWorkspaces() {
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [groups, setGroups] = useState<Groups>({ default: null, pinned: [], recent: [] });
	const [envSource, setEnvSource] = useState<EnvSource>({ workspaces: "unset", defaultCwd: "unset" });
	const [readOnly, setReadOnly] = useState(false);

	const refresh = useCallback(async () => {
		setError(null);
		try {
			const [wsResp, envResp] = await Promise.all([api.listWorkspaces(), settingsApi.listEnv()]);
			const wsEntry = envResp.entries.find((e) => e.key === WORKSPACES_KEY);
			const defaultEntry = envResp.entries.find((e) => e.key === DEFAULT_CWD_KEY);
			const source: EnvSource = {
				workspaces: wsEntry?.source ?? "unset",
				defaultCwd: defaultEntry?.source ?? "unset",
			};
			const classified = classifyWorkspaces(wsResp.workspaces, wsResp.defaultCwd, rawValue(wsEntry));
			setGroups({
				default: classified.default[0] ?? null,
				pinned: classified.pinned,
				recent: classified.recent,
			});
			setEnvSource(source);
			setReadOnly(source.workspaces === "process-env" || source.defaultCwd === "process-env");
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const refreshAndStore = useCallback(async () => {
		await refresh();
		await useStore.getState().refreshWorkspaces();
	}, [refresh]);

	const pin = useCallback(
		async (path: string): Promise<void> => {
			const p = assertPath(path);
			const cur = await readCurrentEnv();
			if (parseWorkspaces(cur.workspacesValue).includes(p)) return;
			const next = addWorkspace(cur.workspacesValue, p);
			await patchEnv({ [WORKSPACES_KEY]: next }, `pin ${p}`);
			await refreshAndStore();
		},
		[refreshAndStore],
	);

	const unpin = useCallback(
		async (path: string): Promise<void> => {
			const p = assertPath(path);
			const cur = await readCurrentEnv();
			if (!parseWorkspaces(cur.workspacesValue).includes(p)) return;
			const next = removeWorkspace(cur.workspacesValue, p);
			await patchEnv({ [WORKSPACES_KEY]: next || null }, `unpin ${p}`);
			await refreshAndStore();
		},
		[refreshAndStore],
	);

	const setDefault = useCallback(
		async (path: string): Promise<void> => {
			const p = assertPath(path);
			const cur = await readCurrentEnv();
			const updates: Record<string, string | null> = { [DEFAULT_CWD_KEY]: p };
			// Previous default becomes pinned only if it was explicitly set before
			// the change (deliberate choice, not the implicit server cwd), is not
			// already pinned, and is not the path being set as the new default (X) —
			// pinning the default folder is redundant, not useful.
			const prevDefault = normalizePath(cur.defaultCwdValue);
			if (
				cur.source.defaultCwd === "env-file" &&
				prevDefault &&
				prevDefault !== p &&
				!parseWorkspaces(cur.workspacesValue).includes(prevDefault)
			) {
				updates[WORKSPACES_KEY] = addWorkspace(cur.workspacesValue, prevDefault);
			}
			await patchEnv(updates, `set default to ${p}`);
			await refreshAndStore();
		},
		[refreshAndStore],
	);

	return {
		loading,
		error,
		groups,
		envSource,
		readOnly,
		pin,
		unpin,
		setDefault,
		refresh,
	};
}
