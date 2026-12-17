import { useEffect, useMemo, useState } from "react";
import { Archive, Plus, RefreshCw, Eye, LogIn } from "lucide-react";
import { useStore } from "@/lib/store";
import { cn, shortPath } from "@/lib/utils";

function samePath(a: string, b: string): boolean {
	const strip = (x: string) => x.trim().replace(/[\\/]+$/, "");
	return !!strip(a) && strip(a) === strip(b);
}

export function Sidebar() {
	const workspaces = useStore((s) => s.workspaces);
	const defaultCwd = useStore((s) => s.defaultCwd);
	const sessions = useStore((s) => s.sessions);
	const activeId = useStore((s) => s.activeId);
	const sessionsById = useStore((s) => s.sessionsById);
	const refreshSessions = useStore((s) => s.refreshSessions);
	const refreshWorkspaces = useStore((s) => s.refreshWorkspaces);
	const createSession = useStore((s) => s.createSession);
	const takeOverSession = useStore((s) => s.takeOverSession);
	const archiveSession = useStore((s) => s.archiveSession);
	const selectSession = useStore((s) => s.selectSession);
	const worktrees = useStore((s) => s.worktrees);
	const worktreeRoot = useStore((s) => s.worktreeRoot);
	const refreshWorktrees = useStore((s) => s.refreshWorktrees);
	const lastCreateWarning = useStore((s) => s.lastCreateWarning);

	const [selectedCwd, setSelectedCwd] = useState<string | "">("");
	const [selectedWorktree, setSelectedWorktree] = useState<string>("");
	const [creating, setCreating] = useState(false);

	const cwdInUse = selectedWorktree || selectedCwd || defaultCwd;
	const inPrimaryCheckout =
		!!worktreeRoot && worktrees.length > 1 && samePath(cwdInUse, worktreeRoot);

	useEffect(() => {
		void refreshWorktrees(selectedCwd || undefined);
		setSelectedWorktree("");
	}, [selectedCwd, refreshWorktrees]);

	const filterCwd = selectedWorktree || selectedCwd;
	const filtered = useMemo(() => {
		if (!filterCwd) return sessions;
		return sessions.filter((s) => samePath(s.cwd, filterCwd));
	}, [sessions, filterCwd]);

	const liveById = useMemo(() => {
		const m = new Map<string, boolean | undefined>();
		for (const s of sessions) m.set(s.id, s.live);
		return m;
	}, [sessions]);

	async function handleNew(): Promise<void> {
		setCreating(true);
		try {
			await createSession({ cwd: cwdInUse });
		} catch (err) {
			console.error(err);
			alert(`Failed to create session: ${String(err)}`);
		} finally {
			setCreating(false);
		}
	}

	async function handleTakeOver(p: string): Promise<void> {
		if (!p) return;
		setCreating(true);
		try {
			await takeOverSession({ cwd: cwdInUse, resumeFromPath: p });
		} catch (err) {
			console.error(err);
			alert(`Failed to take over session: ${String(err)}`);
		} finally {
			setCreating(false);
		}
	}

	async function handleWatch(p: string): Promise<void> {
		if (!p) return;
		setCreating(true);
		try {
			await createSession({ cwd: cwdInUse, resumeFromPath: p, external: true });
		} catch (err) {
			console.error(err);
			alert(`Failed to watch session: ${String(err)}`);
		} finally {
			setCreating(false);
		}
	}

	async function handleArchive(id: string): Promise<void> {
		if (!window.confirm("Archive this session? It will move the session file into the archive folder.")) return;
		try {
			await archiveSession(id);
		} catch (err) {
			console.error(err);
			alert(`Failed to archive session: ${String(err)}`);
		}
	}

	const liveSessions = Object.values(sessionsById).filter((s) => s.external !== true);
	const deckPersisted = filtered.filter((s) => !sessionsById[s.id]);
	const externalPersisted = Object.values(sessionsById)
		.filter((s) => s.external === true)
		.map((s) => ({
			id: s.sessionId,
			path: s.sessionFile ?? "",
			cwd: s.cwd,
			title: s.sessionName ?? undefined,
			createdAt: "",
			updatedAt: "",
			messageCount: 0,
			external: true,
		}));
	const persisted = [...deckPersisted, ...externalPersisted].sort((a, b) =>
		(b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
	);

	return (
		<div className="flex h-full min-h-0 flex-col">
			<div className="space-y-3 px-3 py-3 border-b border-line">
				<div className="flex items-center justify-between">
					<div className="meta">Workspace</div>
					<button
						type="button"
						className="text-ink-3 hover:text-ink"
						onClick={() => void refreshWorkspaces()}
						aria-label="Refresh workspaces"
					>
						<RefreshCw className="h-3 w-3" />
					</button>
				</div>

				<select
					value={selectedCwd}
					onChange={(e) => {
						setSelectedCwd(e.target.value);
						void refreshSessions(e.target.value || undefined);
					}}
					className="field h-7 w-full px-2 font-mono text-xs"
				>
					<option value="">(all workspaces)</option>
					{workspaces.map((w) => (
						<option key={w.cwd} value={w.cwd}>
							{w.label} · {w.sessionCount}
						</option>
					))}
				</select>
				{worktrees.length > 0 ? (
					<>
						<select
							value={selectedWorktree}
							onChange={(e) => {
								setSelectedWorktree(e.target.value);
								void refreshSessions(e.target.value || undefined);
							}}
							className="field h-7 w-full px-2 font-mono text-xs"
							aria-label="Worktree"
						>
							<option value="">(primary checkout)</option>
							{worktrees
								.filter((w) => !w.isPrimary)
								.map((w) => (
									<option key={w.path} value={w.path}>
										{w.label}
										{w.branch ? ` · ${w.branch}` : ""}
									</option>
								))}
						</select>
						{inPrimaryCheckout ? (
							<div className="rounded border border-warning/40 bg-warning/10 px-2 py-1.5 text-2xs text-warning" role="status">
								Session would start in the primary checkout — dev work belongs in a worktree.
							</div>
						) : null}
					</>
				) : null}
				<div className="truncate font-mono text-2xs text-ink-3" title={cwdInUse}>
					{cwdInUse}
				</div>
				<button
					type="button"
					className="btn-primary h-8 w-full text-[13px]"
					onClick={() => void handleNew()}
					disabled={creating}
				>
					<Plus className="h-3.5 w-3.5" />
					New session
				</button>
				{lastCreateWarning ? (
					<div className="rounded border border-warning/40 bg-warning/10 px-2 py-1.5 font-mono text-2xs text-warning" role="status">
						{lastCreateWarning}
					</div>
				) : null}
			</div>

			<div className="flex items-center justify-between px-3 pt-3 pb-1">
				<div className="meta">Sessions · {filtered.length}</div>
				<button
					type="button"
					className="text-ink-3 hover:text-ink"
					onClick={() => void refreshSessions(filterCwd || undefined)}
					aria-label="Refresh sessions"
				>
					<RefreshCw className="h-3 w-3" />
				</button>
			</div>

			<div className="flex-1 overflow-y-auto px-1 pb-3">
				{liveSessions.map((s) => (
					<SessionRow
						key={s.sessionId}
						title={s.sessionName || formatSessionId(s.sessionId)}
						subtitle={shortPath(s.cwd, 30)}
						active={s.sessionId === activeId}
						live
						planMode={s.planMode?.enabled === true}
						onClick={() => selectSession(s.sessionId)}
					/>
				))}

				{liveSessions.length > 0 && persisted.length > 0 ? (
					<div className="my-2 mx-2 border-t border-line" />
				) : null}

			{persisted.map((row) => {
				const isExternal = row.external === true;
				const live = liveById.get(row.id) === true;
				return (
					<SessionRow
						key={row.id}
						title={row.title || formatSessionId(row.id)}
						subtitle={`${shortPath(row.cwd, 26)} · ${row.messageCount}m`}
						meta={formatRelative(row.updatedAt || row.createdAt)}
						ext={isExternal}
						onArchive={() => void handleArchive(row.id)}
						active={row.id === activeId}
						liveExternal={live}
						onClick={() =>
							isExternal ? selectSession(row.id) : !live ? void handleTakeOver(row.path) : undefined
						}
						onWatch={isExternal ? undefined : () => void handleWatch(row.path)}
						onTakeOver={() => void handleTakeOver(row.path)}
						takeOverDisabled={live}
					/>
				);
			})}

				{filtered.length === 0 && liveSessions.length === 0 && persisted.length === 0 ? (
					<div className="px-3 py-6 text-center font-mono text-2xs text-ink-3">
						No sessions yet.
					</div>
				) : null}
			</div>
		</div>
	);
}

function SessionRow({
	title,
	subtitle,
	meta,
	active,
	live,
	planMode,
	ext,
	liveExternal,
	onArchive,
	onWatch,
	onTakeOver,
	takeOverDisabled,
	onClick,
}: {
	title: string;
	subtitle?: string;
	meta?: string;
	active?: boolean;
	live?: boolean;
	planMode?: boolean;
	ext?: boolean;
	liveExternal?: boolean;
	onArchive?: () => void;
	onWatch?: () => void;
	onTakeOver?: () => void;
	takeOverDisabled?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"group block w-full rounded-md px-2 py-1.5 text-left text-[13px] transition-colors",
				active ? "bg-paper-3 text-ink" : "text-ink-2 hover:bg-paper-3/60",
			)}
		>
			<div className="flex items-center gap-1.5">
				{live ? (
					<span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label="live" />
				) : (
					<span className="h-1.5 w-1.5 shrink-0 rounded-full bg-line-strong" />
				)}
				<span className="truncate">{title}</span>
				{ext ? (
					<span
						className="shrink-0 rounded border border-line-strong px-1 py-px font-mono text-[10px] uppercase tracking-meta text-ink-3"
						title="External session"
					>
						ext
					</span>
				) : null}
				{liveExternal ? (
					<span
						className="shrink-0 rounded border border-accent/50 bg-accent/10 px-1 py-px font-mono text-[10px] uppercase tracking-meta text-accent"
						title="Owned by a live external omp process"
					>
						live
					</span>
				) : null}
				{planMode ? (
					<span
						className="ml-auto shrink-0 rounded border border-thinking/40 bg-thinking/10 px-1 py-px font-mono text-[10px] uppercase tracking-meta text-thinking"
						title="Plan mode active"
					>
						plan
					</span>
				) : null}
			</div>
			{subtitle ? (
				<div className="mt-0.5 truncate pl-3 font-mono text-2xs text-ink-3">
					{subtitle}
				</div>
			) : null}
			{meta || onArchive || onWatch || onTakeOver ? (
				<div className="flex items-center gap-2 pl-3 font-mono text-2xs text-ink-4">
					<span className="truncate">{meta}</span>
					<span className="ml-auto flex shrink-0 items-center gap-1.5">
						{onTakeOver ? (
							<button
								type="button"
								aria-label="Take over"
								title={
									takeOverDisabled
										? "Session is live — take over once the external process exits"
										: "Take over — own the session deck-side (deck-owned)"
								}
								disabled={takeOverDisabled}
								onClick={(e) => {
									e.stopPropagation();
									onTakeOver();
								}}
								className="flex items-center gap-1 rounded border border-line px-1.5 py-px text-2xs text-ink-3 transition-colors hover:border-line-strong hover:text-ink disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink-3"
							>
								<LogIn className="h-3 w-3" />
								Take over
							</button>
						) : null}
						{onWatch ? (
							<button
								type="button"
								aria-label="Watch"
								title="Watch read-only — tail the session without taking ownership"
								onClick={(e) => {
									e.stopPropagation();
									onWatch();
								}}
								className="flex items-center gap-1 rounded border border-line px-1.5 py-px text-2xs text-ink-3 transition-colors hover:border-line-strong hover:text-ink"
							>
								<Eye className="h-3 w-3" />
								Watch
							</button>
						) : null}
					</span>
					{onArchive ? (
						<span
							role="button"
							tabIndex={0}
							title="Archive session"
							aria-label="Archive session"
							onClick={(e) => {
								e.stopPropagation();
								onArchive();
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.preventDefault();
									e.stopPropagation();
									onArchive();
								}
							}}
							className="ml-auto shrink-0 text-ink-3 transition-colors hover:text-ink"
						>
							<Archive size={12} />
						</span>
					) : null}
				</div>
			) : null}
		</button>
	);
}

function formatSessionId(id: string): string {
	if (id.length <= 8) return id;
	return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

const RELATIVE_THRESHOLDS: Array<[number, string]> = [
	[60_000, "just now"],
	[3_600_000, "m"],
	[86_400_000, "h"],
	[2_592_000_000, "d"],
];

function formatRelative(ts: string): string {
	if (!ts) return "";
	const d = new Date(ts);
	if (Number.isNaN(d.getTime())) return ts;
	const diff = Date.now() - d.getTime();
	if (diff < 0) return d.toLocaleDateString();
	const first = RELATIVE_THRESHOLDS[0];
	if (!first || diff < first[0]) return "just now";
	for (let i = 1; i < RELATIVE_THRESHOLDS.length; i++) {
		const cur = RELATIVE_THRESHOLDS[i];
		const prev = RELATIVE_THRESHOLDS[i - 1];
		if (!cur || !prev) continue;
		if (diff < cur[0]) return `${Math.floor(diff / prev[0])}${cur[1]} ago`;
	}
	return d.toLocaleDateString();
}
