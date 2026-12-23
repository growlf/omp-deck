import type {
	CreateSessionRequest,
	CreateSessionResponse,
	ListFilePathsResponse,
	ListModelsResponse,
	ListSessionsResponse,
	ListSlashCommandsResponse,
	ListWorkspacesResponse,
	ListWorktreesResponse,
	ModelRef,
} from "@omp-deck/protocol";

export interface DraftImage {
	name: string;
	mimeType: string;
	/** Base64-encoded image bytes. */
	data: string;
}

export interface DraftSnapshot {
	revision: number;
	text: string;
	images: DraftImage[];
}

const BASE = "/api";

export class ApiError extends Error {
	constructor(
		public status: number,
		public path: string,
		public payload: string,
	) {
		super(`HTTP ${status} ${path}: ${payload}`);
		this.name = "ApiError";
	}

	/** Server error code from the JSON payload (e.g. "session-live"). */
	get code(): string | undefined {
		try {
			const parsed = JSON.parse(this.payload) as { code?: unknown };
			return typeof parsed.code === "string" ? parsed.code : undefined;
		} catch {
			return undefined;
		}
	}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`${BASE}${path}`, {
		...init,
		headers: {
			"content-type": "application/json",
			...(init?.headers ?? {}),
		},
	});
	if (!res.ok) {
		let body: string;
		try {
			body = await res.text();
		} catch {
			body = "(unreadable body)";
		}
		throw new ApiError(res.status, path, body);
	}
	return (await res.json()) as T;
}

export const api = {
	listWorkspaces(): Promise<ListWorkspacesResponse> {
		return request<ListWorkspacesResponse>("/workspaces");
	},
	listWorktrees(cwd?: string): Promise<ListWorktreesResponse> {
		const q = cwd ? `?cwd=${encodeURIComponent(cwd)}` : "";
		return request<ListWorktreesResponse>(`/worktrees${q}`);
	},
	listSessions(cwd?: string): Promise<ListSessionsResponse> {
		const q = cwd ? `?cwd=${encodeURIComponent(cwd)}` : "";
		return request<ListSessionsResponse>(`/sessions${q}`);
	},
	createSession(body: CreateSessionRequest): Promise<CreateSessionResponse> {
		return request<CreateSessionResponse>("/sessions", {
			method: "POST",
			body: JSON.stringify(body),
		});
	},
	abortSession(id: string): Promise<{ ok: true }> {
		return request(`/sessions/${encodeURIComponent(id)}/abort`, { method: "POST" });
	},
	renameSession(id: string, name: string): Promise<{ ok: true; sessionId: string }> {
		return request(`/sessions/${encodeURIComponent(id)}`, {
			method: "PATCH",
			body: JSON.stringify({ name }),
		});
	},
	listModels(sessionId?: string): Promise<ListModelsResponse> {
		const q = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
		return request<ListModelsResponse>(`/models${q}`);
	},
	setSessionModel(id: string, model: ModelRef): Promise<{ ok: true; sessionId: string }> {
		return request(`/sessions/${encodeURIComponent(id)}`, {
			method: "PATCH",
			body: JSON.stringify({ model }),
		});
	},
	compactSession(id: string, focus?: string): Promise<{ ok: true }> {
		const body = focus && focus.trim().length > 0 ? JSON.stringify({ focus: focus.trim() }) : "";
		const init: RequestInit = { method: "POST" };
		if (body) {
			init.body = body;
			init.headers = { "content-type": "application/json" };
		}
		return request(`/sessions/${encodeURIComponent(id)}/compact`, init);
	},
	disposeSession(id: string): Promise<{ ok: true }> {
		return request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
	},
	/** Per-session draft persistence (server-side, opt-in). */
	getDraft(id: string): Promise<DraftSnapshot> {
		return request<DraftSnapshot>(`/sessions/${encodeURIComponent(id)}/draft`);
	},
	putDraft(
		id: string,
		body: { text: string; images?: DraftImage[]; expectedRevision?: number },
	): Promise<{ revision: number }> {
		return request<{ revision: number }>(`/sessions/${encodeURIComponent(id)}/draft`, {
			method: "PUT",
			body: JSON.stringify(body),
		});
	},
	deleteDraft(id: string): Promise<{ ok: true }> {
		return request(`/sessions/${encodeURIComponent(id)}/draft`, { method: "DELETE" });
	},
	listSlashCommands(cwd?: string, sessionId?: string): Promise<ListSlashCommandsResponse> {
		const params = new URLSearchParams();
		if (cwd) params.set("cwd", cwd);
		if (sessionId) params.set("sessionId", sessionId);
		const q = params.toString() ? `?${params.toString()}` : "";
		return request<ListSlashCommandsResponse>(`/slash-commands${q}`);
	},
	completeFilePath(cwd: string, q: string, limit = 20): Promise<ListFilePathsResponse> {
		const params = new URLSearchParams({ cwd, q, limit: String(limit) });
		return request<ListFilePathsResponse>(`/fs/complete?${params.toString()}`);
	},
	browseDir(path: string, limit = 500): Promise<{ entries: { path: string; name: string; isDir: boolean }[] }> {
		const params = new URLSearchParams({ path, limit: String(limit) });
		return request<{ entries: { path: string; name: string; isDir: boolean }[] }>(`/fs/browse?${params.toString()}`);
	},
	createDir(path: string): Promise<{ path: string }> {
		return request<{ path: string }>("/fs/mkdir", {
			method: "POST",
			body: JSON.stringify({ path }),
		});
	},
	async validatePath(path: string): Promise<{ ok: true } | { ok: false; error: string }> {
		// Reuse browseDir: a successful browse means the path is a readable directory,
		// even when it holds zero entries — an empty directory is a valid workspace root.
		// Failures (missing path, a file, unreadable) convert into { ok: false; error }.
		try {
			await this.browseDir(path, 1);
			return { ok: true };
		} catch (e) {
			return { ok: false, error: e instanceof Error ? e.message : String(e) };
		}
	},
	archiveSession(id: string): Promise<{ archivedTo: string | null; error?: string }> {
		return request(`/sessions/${encodeURIComponent(id)}/archive`, {
			method: "POST",
			body: JSON.stringify({}),
		});
	},
	sessionLease(id: string): Promise<{ live: boolean | null }> {
		return request<{ live: boolean | null }>(`/sessions/${encodeURIComponent(id)}/lease`);
	},
};
