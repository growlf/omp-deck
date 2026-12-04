import { useCallback, useEffect, useMemo, useState } from "react";
import {
	ArrowLeft,
	Bot,
	Loader2,
	Pencil,
	Plus,
	RefreshCw,
	Search,
	Sparkles,
	Trash2,
} from "lucide-react";
import type {
	AgentSummary,
	AgentDetailResponse,
	ListSkillsResponse,
	SkillSummary,
	SkillDetailResponse,
} from "@omp-deck/protocol";

import { Layout } from "@/components/Layout";
import { Markdown } from "@/lib/markdown";
import { skillsApi } from "@/lib/skills-api";
import { agentsApi } from "@/lib/agents-api";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";

type Tab = "skills" | "agents";
type LevelFilter = "all" | "user" | "project";

const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function providerPriority(provider: string): number {
	const order = [
		"native",
		"claude-plugins",
		"claude",
		"codex",
		"opencode",
		"cursor",
		"windsurf",
		"cline",
		"gemini",
		"agents",
		"custom",
	];
	const i = order.indexOf(provider);
	return i === -1 ? order.length : i;
}

function formatBytes(n: number): string {
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
	return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function ProviderBadge({ provider, label }: { provider: string; label: string }) {
	const native = provider === "native";
	return (
		<Badge tone={native ? "accent" : "muted"}>{label}</Badge>
	);
}

function LevelBadge({ level }: { level: "user" | "project" }) {
	return <Badge tone={level === "user" ? "default" : "muted"}>{level}</Badge>;
}

function TagRow({ label, values }: { label: string; values: readonly string[] }) {
	if (!values.length) return null;
	return (
		<div className="flex flex-wrap items-baseline gap-1.5">
			<span className="meta">{label}</span>
			{values.slice(0, 12).map((v) => (
				<span
					key={v}
					className="rounded bg-paper-3 px-1.5 py-0.5 font-mono text-2xs text-ink-3"
				>
					{v}
				</span>
			))}
			{values.length > 12 ? (
				<span className="text-2xs text-ink-4">+{values.length - 12}</span>
			) : null}
		</div>
	);
}

function formatBody(body: string): string {
	if (!body) return "";
	return body.length > 60_000 ? `${body.slice(0, 60_000)}\n\n… (truncated)` : body;
}

export function CapabilitiesView() {
	const [tab, setTab] = useState<Tab>("skills");
	const [search, setSearch] = useState("");

	// Skills state
	const [skills, setSkills] = useState<SkillSummary[] | null>(null);
	const [skillsLoading, setSkillsLoading] = useState(true);
	const [skillsError, setSkillsError] = useState<string | undefined>();
	const [providerFilter, setProviderFilter] = useState<string>("all");
	const [levelFilter, setLevelFilter] = useState<LevelFilter>("all");
	const [skillsSelectedId, setSkillsSelectedId] = useState<string>();
	const [skillsDetail, setSkillsDetail] = useState<SkillDetailResponse | null>(null);
	const [skillsDetailLoading, setSkillsDetailLoading] = useState(false);
	const [skillsDetailError, setSkillsDetailError] = useState<string | undefined>();

	// Agents state
	const [agents, setAgents] = useState<AgentSummary[] | null>(null);
	const [agentsLoading, setAgentsLoading] = useState(true);
	const [agentsError, setAgentsError] = useState<string | undefined>();
	const [agentsSelectedId, setAgentsSelectedId] = useState<string>();
	const [agentsDetail, setAgentsDetail] = useState<AgentDetailResponse | null>(null);
	const [agentsDetailLoading, setAgentsDetailLoading] = useState(false);
	const [agentsDetailError, setAgentsDetailError] = useState<string | undefined>();

	const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

	const [writeBusy, setWriteBusy] = useState(false);
	const [writeError, setWriteError] = useState<string | undefined>();
	const [formOpen, setFormOpen] = useState(false);
	const [formKind, setFormKind] = useState<Tab>("skills");
	const [formMode, setFormMode] = useState<"create" | "edit">("create");
	const [editingId, setEditingId] = useState<string | undefined>();
	const [formError, setFormError] = useState<string | undefined>();
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deleteKind, setDeleteKind] = useState<Tab>("skills");
	const [deleteId, setDeleteId] = useState<string>("");
	const [deleteBusy, setDeleteBusy] = useState(false);
	const [deleteError, setDeleteError] = useState<string | undefined>();
	const [toastMsg, setToastMsg] = useState<string | undefined>();

	const skillsChangeCounter = useStore((s) => s.skillsChangeCounter);

	const refreshSkills = useCallback(async (): Promise<void> => {
		setSkillsLoading(true);
		try {
			const next = await skillsApi.list();
			setSkills(next.skills);
			setSkillsError(undefined);
		} catch (e) {
			setSkillsError(String((e as Error).message ?? e));
			setSkills([]);
		} finally {
			setSkillsLoading(false);
		}
	}, []);

	const refreshAgents = useCallback(async (): Promise<void> => {
		setAgentsLoading(true);
		try {
			const next = await agentsApi.list();
			setAgents(next.agents);
			setAgentsError(undefined);
		} catch (e) {
			setAgentsError(String((e as Error).message ?? e));
			setAgents([]);
		} finally {
			setAgentsLoading(false);
		}
	}, []);

	useEffect(() => {
		void refreshSkills();
		void refreshAgents();
	}, [refreshSkills, refreshAgents]);

	useEffect(() => {
		if (skillsChangeCounter === 0) return;
		void refreshSkills();
		void refreshAgents();
	}, [skillsChangeCounter, refreshSkills, refreshAgents]);

	// ── Skills filtering ──────────────────────────────────────────────────
	const providers = useMemo(() => {
		const set = new Map<string, string>();
		for (const s of skills ?? []) set.set(s.provider, s.providerLabel);
		return Array.from(set.entries()).map(([id, label]) => ({ id, label })).sort((a, b) => {
			const pi = providerPriority(a.id) - providerPriority(b.id);
			if (pi !== 0) return pi;
			return a.id.localeCompare(b.id);
		});
	}, [skills]);

	const filteredSkills = useMemo(() => {
		const list = skills ?? [];
		const q = search.trim().toLowerCase();
		return list
			.filter((s) => {
				if (providerFilter !== "all" && s.provider !== providerFilter) return false;
				if (levelFilter !== "all" && s.level !== levelFilter) return false;
				if (!q) return true;
				const hay = [
					s.name,
					s.dirName,
					s.providerLabel,
					s.pluginName ?? "",
					s.frontmatter.description ?? "",
					(s.frontmatter.triggers ?? []).join(" "),
					(s.frontmatter.tags ?? []).join(" "),
				]
					.join(" ")
					.toLowerCase();
				return hay.includes(q);
			})
			.sort((a, b) => providerPriority(a.provider) - providerPriority(b.provider));
	}, [skills, search, providerFilter, levelFilter]);

	const filteredAgents = useMemo(() => {
		const list = agents ?? [];
		const q = search.trim().toLowerCase();
		return list
			.filter((a) => {
				if (!q) return true;
				const hay = [
					a.name,
					a.fileName,
					a.frontmatter.description ?? "",
					(a.frontmatter.tools ?? []).join(" "),
					a.frontmatter.model ?? "",
				]
					.join(" ")
					.toLowerCase();
				return hay.includes(q);
			})
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [agents, search]);

	const selectedSkill = filteredSkills.find((s) => s.id === skillsSelectedId) ?? filteredSkills[0];
	const selectedAgent = filteredAgents.find((a) => a.id === agentsSelectedId) ?? filteredAgents[0];

	useEffect(() => {
		if (!selectedSkill) {
			setSkillsDetail(null);
			setSkillsDetailError(undefined);
			return;
		}
		let cancelled = false;
		setSkillsDetailLoading(true);
		setSkillsDetailError(undefined);
		skillsApi
			.detail(selectedSkill.id)
			.then((d) => {
				if (cancelled) return;
				setSkillsDetail(d);
			})
			.catch((e) => {
				if (cancelled) return;
				setSkillsDetailError(String((e as Error).message ?? e));
			})
			.finally(() => {
				if (cancelled) return;
				setSkillsDetailLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [selectedSkill?.id, skillsChangeCounter]);

	useEffect(() => {
		if (!selectedAgent) {
			setAgentsDetail(null);
			setAgentsDetailError(undefined);
			return;
		}
		let cancelled = false;
		setAgentsDetailLoading(true);
		setAgentsDetailError(undefined);
		agentsApi
			.detail(selectedAgent.id)
			.then((d) => {
				if (cancelled) return;
				setAgentsDetail(d);
			})
			.catch((e) => {
				if (cancelled) return;
				setAgentsDetailError(String((e as Error).message ?? e));
			})
			.finally(() => {
				if (cancelled) return;
				setAgentsDetailLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [selectedAgent?.id, skillsChangeCounter]);

	// ── Write flow ────────────────────────────────────────────────────────
	const canWriteSkill = (s: SkillSummary) => s.provider === "native" && s.level === "user";
	const canWriteAgent = () => true;

	const openCreate = (k: Tab) => {
		setFormKind(k);
		setFormMode("create");
		setEditingId(undefined);
		setFormError(undefined);
		setFormOpen(true);
	};
	const openEdit = (k: Tab, id: string) => {
		setFormKind(k);
		setFormMode("edit");
		setEditingId(id);
		setFormError(undefined);
		setFormOpen(true);
	};
	const closeForm = () => {
		setFormOpen(false);
		setFormError(undefined);
		setEditingId(undefined);
	};
	const openDelete = (k: Tab, id: string) => {
		setDeleteKind(k);
		setDeleteId(id);
		setDeleteError(undefined);
		setDeleteOpen(true);
	};

	const submitForm = async (kind: Tab, mode: "create" | "edit", input: {
		name: string;
		description?: string;
		model?: string;
		tools?: string[];
		thinkingLevel?: string;
		body?: string;
	}) => {
		const slug = input.name.trim();
		if (!slug) {
			setFormError("Name is required.");
			return false;
		}
		if (!SLUG_RE.test(slug)) {
			setFormError("Slug must be 1-64 chars: start with a letter/number, then letters, numbers, '.', '_', '-'.");
			return false;
		}
		if (mode === "create" && kind === "skills" && !input.description?.trim() && !input.body?.trim()) {
			setFormError("A new skill needs a description or a body (otherwise it would be empty).");
			return false;
		}
		if (mode === "create" && kind === "agents" && !input.body?.trim() && !input.description?.trim()) {
			setFormError("A new agent needs a description or a body (otherwise it would be empty).");
			return false;
		}
		setWriteBusy(true);
		setFormError(undefined);
		try {
			if (kind === "skills") {
				if (mode === "create") {
					await skillsApi.create({
						name: slug,
						description: input.description?.trim() || undefined,
						model: input.model?.trim() || undefined,
						body: input.body?.trim() || undefined,
					});
				} else {
					await skillsApi.update(editingId!, {
						name: slug,
						// Edit mode sends the raw trimmed value (even empty) so the
						// server deletes the key instead of leaving the old value —
						// an empty field must mean "clear", not "keep".
						description: input.description?.trim() ?? "",
						model: input.model?.trim() ?? "",
						body: input.body?.trim() || undefined,
					});
				}
			} else {
				if (mode === "create") {
					await agentsApi.create({
						name: slug,
						description: input.description?.trim() || undefined,
						tools: input.tools && input.tools.length > 0 ? input.tools : undefined,
						model: input.model?.trim() || undefined,
						thinkingLevel: input.thinkingLevel?.trim() || undefined,
						body: input.body?.trim() || undefined,
					});
				} else {
					await agentsApi.update(editingId!, {
						name: slug,
						// Edit mode sends the raw trimmed value (even empty) so the
						// server deletes the key instead of leaving the old value —
						// an empty field must mean "clear", not "keep".
						description: input.description?.trim() ?? "",
						tools: input.tools ?? [],
						model: input.model?.trim() ?? "",
						thinkingLevel: input.thinkingLevel?.trim() ?? "",
						body: input.body?.trim() || undefined,
					});
				}
			}
			await refreshSkills();
			await refreshAgents();
			setToastMsg(`${mode === "create" ? "Created" : "Updated"} ${kind === "skills" ? "skill" : "agent"} "${slug}"`);
			setTimeout(() => setToastMsg(undefined), 4000);
			closeForm();
			return true;
		} catch (e) {
			setFormError(String((e as Error).message ?? e));
			return false;
		} finally {
			setWriteBusy(false);
		}
	};

	const confirmDelete = async () => {
		setDeleteBusy(true);
		setDeleteError(undefined);
		try {
			if (deleteKind === "skills") {
				await skillsApi.delete(deleteId);
				await refreshSkills();
				setSkillsSelectedId(undefined);
			} else {
				await agentsApi.delete(deleteId);
				await refreshAgents();
				setAgentsSelectedId(undefined);
			}
			setToastMsg(`Deleted ${deleteKind === "skills" ? "skill" : "agent"}`);
			setTimeout(() => setToastMsg(undefined), 4000);
			setDeleteOpen(false);
			setDeleteId("");
		} catch (e) {
			setDeleteError(String((e as Error).message ?? e));
		} finally {
			setDeleteBusy(false);
		}
	};

	const deleteSummary = (kind: Tab, id: string): string => {
		if (kind === "skills") {
			const s = (skills ?? []).find((x) => x.id === id);
			return s ? s.name : id;
		}
		const a = (agents ?? []).find((x) => x.id === id);
		return a ? a.name : id;
	};

	// ── Render ────────────────────────────────────────────────────────────
	const isSkills = tab === "skills";
	const items = isSkills ? filteredSkills : filteredAgents;
	const isLoading = isSkills ? skillsLoading : agentsLoading;
	const itemsError = isSkills ? skillsError : agentsError;
	const selectedId = isSkills ? selectedSkill?.id : selectedAgent?.id;
	const selectedName = isSkills ? selectedSkill?.name : selectedAgent?.name;
	const selectedDetailLoading = isSkills ? skillsDetailLoading : agentsDetailLoading;
	const selectedDetailError = isSkills ? skillsDetailError : agentsDetailError;
	const selectedDetail = isSkills ? skillsDetail : agentsDetail;

	const total = isSkills ? (skills ?? []).length : (agents ?? []).length;
	const count = items.length;

	// Keyboard: "/" focuses search
	useEffect(() => {
		function onKey(e: KeyboardEvent) {
			if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
				e.preventDefault();
				(document.querySelector("[data-capabilities-search]") as HTMLInputElement | null)?.focus();
			}
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return (
		<>
		<Layout
			sidebar={
				<CapabilitiesSidebar
					tab={tab}
					providers={providers}
					providerFilter={providerFilter}
					levelFilter={levelFilter}
					skills={skills ?? []}
					agents={agents ?? []}
					onProviderFilter={(p) => setProviderFilter(p)}
					onLevelFilter={(lv) => setLevelFilter(lv)}
					onTabChange={(t) => {
						setTab(t);
						setSearch("");
						setMobileDetailOpen(false);
					}}
					totalCount={total}
				/>
			}
			main={
				<div className="flex h-full min-h-0 flex-col">
					<header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-paper px-4">
						<div className="font-mono text-meta uppercase tracking-meta text-ink-3">Capabilities</div>
						<TabSwitch tab={tab} onTabChange={(t) => {
							setTab(t);
							setSearch("");
							setMobileDetailOpen(false);
						}} />
						<div className="ml-auto flex items-center gap-2">
							<div className="relative">
								<Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
								<input
									data-capabilities-search
									type="text"
									value={search}
									onChange={(e) => setSearch(e.target.value)}
									placeholder={`Search ${isSkills ? "skills" : "agents"}…  ("/")`}
									className="h-8 w-56 rounded-md border border-line bg-paper-2 pl-7 pr-2 text-xs text-ink outline-none focus:border-accent"
								/>
							</div>
							<Button variant="ghost" size="sm" onClick={() => {
								void refreshSkills();
								void refreshAgents();
							}} title="Refresh">
								<RefreshCw className="h-3.5 w-3.5" />
							</Button>
							<Button
								variant="primary"
								size="sm"
								onClick={() => openCreate(tab)}
							>
								<Plus className="h-3.5 w-3.5" /> New {isSkills ? "skill" : "agent"}
							</Button>
						</div>
					</header>

					<div className="flex flex-1 overflow-hidden">
						{/* List column */}
						<div
							className={cn(
								"flex w-full flex-col overflow-hidden border-r border-line bg-paper lg:w-[30rem] lg:shrink-0",
								mobileDetailOpen ? "hidden lg:flex" : "flex",
							)}
						>
							{itemsError && (
								<div className="border-b border-line bg-danger/10 px-3 py-2 text-xs text-danger">
									{itemsError}
								</div>
							)}
							<div className="min-h-0 flex-1 overflow-y-auto">
								{isLoading ? (
									<div className="flex h-full items-center justify-center text-ink-3">
										<Loader2 className="h-4 w-4 animate-spin" />
									</div>
								) : items.length === 0 ? (
									<EmptyList isSkills={isSkills} total={total} />
								) : (
									items.map((item) => {
										const id = isSkills ? (item as SkillSummary).id : (item as AgentSummary).id;
										const isSelected = id === selectedId;
										return isSkills ? (
											<SkillRow
												key={id}
												skill={item as SkillSummary}
												active={isSelected}
												onClick={() => {
													setSkillsSelectedId((item as SkillSummary).id);
													setMobileDetailOpen(true);
												}}
											/>
										) : (
											<AgentRow
												key={id}
												agent={item as AgentSummary}
												active={isSelected}
												onClick={() => {
													setAgentsSelectedId((item as AgentSummary).id);
													setMobileDetailOpen(true);
												}}
											/>
										);
									})
								)}
							</div>
						</div>

						{/* Detail pane */}
						<DetailPane
							tab={tab}
							isLoading={selectedDetailLoading}
							error={selectedDetailError}
							detail={selectedDetail}
							selected={isSkills ? (selectedSkill as SkillSummary | undefined) : (selectedAgent as AgentSummary | undefined)}
							canWrite={isSkills ? (selectedSkill ? canWriteSkill(selectedSkill) : false) : selectedAgent !== undefined}
							mobileOpen={mobileDetailOpen}
							onBack={() => setMobileDetailOpen(false)}
							onEdit={() => {
								if (!selectedId) return;
								openEdit(tab, selectedId);
							}}
							onDelete={() => {
								if (!selectedId) return;
								openDelete(tab, selectedId);
							}}
						/>
					</div>
				</div>
			}
			inspector={
				<CapabilitiesInspector
					tab={tab}
					total={total}
					count={count}
					selectedName={selectedName}
					selected={isSkills ? selectedSkill : selectedAgent}
					canWrite={isSkills ? (selectedSkill ? canWriteSkill(selectedSkill) : false) : selectedAgent !== undefined}
					onEdit={() => {
						if (!selectedId) return;
						openEdit(tab, selectedId);
					}}
					onDelete={() => {
						if (!selectedId) return;
						openDelete(tab, selectedId);
					}}
				/>
			}
		/>

		{/* Create/edit modal */}
		<CapabilityFormModal
			key={`${formKind}-${formMode}-${editingId ?? "new"}`}
			open={formOpen}
			kind={formKind}
			mode={formMode}
			targetId={editingId}
			targetSkill={formKind === "skills" ? skillsDetail : null}
			targetAgent={formKind === "agents" ? agentsDetail : null}
			busy={writeBusy}
			error={formError}
			onClose={closeForm}
			onSubmit={async (input) => {
				await submitForm(formKind, formMode, input);
			}}
		/>

		{/* Delete confirm modal */}
		<Modal open={deleteOpen} onClose={() => { setDeleteOpen(false); setDeleteId(""); }} widthClass="max-w-md">
			<div className="p-5">
				<h2 className="font-mono text-meta uppercase tracking-meta text-ink-3">
					Delete {deleteKind === "skills" ? "skill" : "agent"}?
				</h2>
				<p className="mt-3 text-sm text-ink">
					You're about to delete <span className="font-mono font-medium">{deleteSummary(deleteKind, deleteId)}</span>.
					This removes the file from disk and cannot be undone from this screen.
				</p>
				{deleteError && (
					<div className="mt-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
						{deleteError}
					</div>
				)}
				<div className="mt-5 flex items-center justify-end gap-2">
					<Button variant="ghost" onClick={() => { setDeleteOpen(false); setDeleteId(""); }}>Cancel</Button>
					<Button variant="danger" onClick={confirmDelete} disabled={deleteBusy}>
						{deleteBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
						Delete
					</Button>
				</div>
			</div>
		</Modal>

		{toastMsg && (
			<div className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2 rounded-md border border-line bg-paper px-4 py-2 text-xs text-ink shadow-lg">
				{toastMsg}
			</div>
		)}
		</>
	);

}

// ─────────────────────────────────────────────────────────────────────────────
// Sidebar
// ─────────────────────────────────────────────────────────────────────────────

function CapabilitiesSidebar({
	tab,
	providers,
	providerFilter,
	levelFilter,
	skills,
	agents,
	onProviderFilter,
	onLevelFilter,
	onTabChange,
	totalCount,
}: {
	tab: Tab;
	providers: { id: string; label: string }[];
	providerFilter: string;
	levelFilter: LevelFilter;
	skills: SkillSummary[];
	agents: AgentSummary[];
	onProviderFilter: (p: string) => void;
	onLevelFilter: (l: LevelFilter) => void;
	onTabChange: (t: Tab) => void;
	totalCount: number;
}) {
	return (
		<aside className="flex h-full flex-col overflow-y-auto border-r border-line bg-paper-2/50 p-3">
			<div className="meta">Capabilities</div>
			<div className="mt-2 flex flex-col gap-2">
				<button
					type="button"
					onClick={() => onTabChange("skills")}
					className={cn(
						"flex items-center gap-2 rounded-md border px-2 py-2 text-left text-xs transition-colors",
						tab === "skills" ? "border-accent bg-accent-soft/40 text-accent" : "border-line bg-paper text-ink-3 hover:bg-paper-3 hover:text-ink",
					)}
				>
					<Sparkles className="h-4 w-4" />
					<div className="flex-1">
						<div className="name font-medium">Skills</div>
						<div className="text-2xs text-ink-4">{skills.length} discovered</div>
					</div>
				</button>
				<button
					type="button"
					onClick={() => onTabChange("agents")}
					className={cn(
						"flex items-center gap-2 rounded-md border px-2 py-2 text-left text-xs transition-colors",
						tab === "agents" ? "border-accent bg-accent-soft/40 text-accent" : "border-line bg-paper text-ink-3 hover:bg-paper-3 hover:text-ink",
					)}
				>
					<Bot className="h-4 w-4" />
					<div className="flex-1">
						<div className="name font-medium">Agents</div>
						<div className="text-2xs text-ink-4">{agents.length} personas</div>
					</div>
				</button>
			</div>

			{tab === "skills" && (
				<>
					<div className="meta mt-4">Provider</div>
					<FilterRow
						label="All"
						count={skills.length}
						active={providerFilter === "all"}
						onClick={() => onProviderFilter("all")}
					/>
					{providers.map((p) => (
						<FilterRow
							key={p.id}
							label={p.label}
							count={skills.filter((s) => s.provider === p.id).length}
							active={providerFilter === p.id}
							onClick={() => onProviderFilter(p.id)}
						/>
					))}
					<div className="meta mt-4">Scope</div>
					<FilterRow
						label="All"
						count={skills.length}
						active={levelFilter === "all"}
						onClick={() => onLevelFilter("all")}
					/>
					<FilterRow
						label="User"
						count={skills.filter((s) => s.level === "user").length}
						active={levelFilter === "user"}
						onClick={() => onLevelFilter("user")}
					/>
					<FilterRow
						label="Project"
						count={skills.filter((s) => s.level === "project").length}
						active={levelFilter === "project"}
						onClick={() => onLevelFilter("project")}
					/>
				</>
			)}

			<div className="mt-auto pt-4">
				<div className="meta">Total</div>
				<div className="mt-1 text-lg font-medium text-ink">{totalCount}</div>
			</div>
		</aside>
	);
}

function FilterRow({
	label,
	count,
	active,
	onClick,
}: {
	label: string;
	count: number;
	active: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors",
				active ? "bg-accent-soft text-accent" : "text-ink-3 hover:bg-paper-3 hover:text-ink",
			)}
		>
			<span className="font-mono uppercase tracking-meta">{label}</span>
			<span className="font-mono text-2xs text-ink-4">{count}</span>
		</button>
	);
}

function TabSwitch({ tab, onTabChange }: { tab: Tab; onTabChange: (t: Tab) => void }) {
	return (
		<div className="flex items-center gap-1 rounded-md border border-line bg-paper-2 p-0.5">
			<button
				type="button"
				onClick={() => onTabChange("skills")}
				className={cn(
					"flex items-center gap-1.5 rounded px-2 py-1 font-mono text-2xs uppercase tracking-meta transition-colors",
					tab === "skills" ? "bg-paper text-accent shadow-sm" : "text-ink-3 hover:text-ink",
				)}
			>
				<Sparkles className="h-3 w-3" /> Skills
			</button>
			<button
				type="button"
				onClick={() => onTabChange("agents")}
				className={cn(
					"flex items-center gap-1.5 rounded px-2 py-1 font-mono text-2xs uppercase tracking-meta transition-colors",
					tab === "agents" ? "bg-paper text-accent shadow-sm" : "text-ink-3 hover:text-ink",
				)}
			>
				<Bot className="h-3 w-3" /> Agents
			</button>
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Rows
// ─────────────────────────────────────────────────────────────────────────────

function SkillRow({ skill, active, onClick }: { skill: SkillSummary; active: boolean; onClick: () => void }) {
	const native = skill.provider === "native";
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"flex w-full items-start gap-2 border-b border-line/50 px-3 py-2.5 text-left transition-colors",
				active ? "bg-accent-soft/40" : "hover:bg-paper-2",
			)}
		>
			<Sparkles className={cn("mt-0.5 h-4 w-4 shrink-0", native ? "text-accent" : "text-ink-3")} />
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="truncate font-mono text-xs font-medium text-ink">{skill.name}</span>
					<LevelBadge level={skill.level} />
				</div>
				<div className="mt-0.5 flex items-center gap-1.5">
					<ProviderBadge provider={skill.provider} label={skill.providerLabel} />
					{skill.pluginName && <span className="truncate text-2xs text-ink-4">{skill.pluginName}</span>}
				</div>
				{skill.frontmatter.description && (
					<div className="mt-1 line-clamp-2 text-xs text-ink-3">{skill.frontmatter.description}</div>
				)}
			</div>
		</button>
	);
}

function AgentRow({ agent, active, onClick }: { agent: AgentSummary; active: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"flex w-full items-start gap-2 border-b border-line/50 px-3 py-2.5 text-left transition-colors",
				active ? "bg-accent-soft/40" : "hover:bg-paper-2",
			)}
		>
			<Bot className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="truncate font-mono text-xs font-medium text-ink">{agent.name}</span>
					{agent.frontmatter.model && (
						<span className="truncate text-2xs text-ink-4">{agent.frontmatter.model}</span>
					)}
				</div>
				<div className="mt-0.5 truncate text-xs text-ink-3">
					{agent.frontmatter.description ?? agent.fileName}
				</div>
				{agent.frontmatter.tools && agent.frontmatter.tools.length > 0 && (
					<div className="mt-1 flex flex-wrap gap-1">
						{agent.frontmatter.tools.slice(0, 6).map((t) => (
							<span key={t} className="rounded bg-paper-3 px-1.5 py-0.5 font-mono text-2xs text-ink-3">
								{t}
							</span>
						))}
						{agent.frontmatter.tools.length > 6 && (
							<span className="text-2xs text-ink-4">+{agent.frontmatter.tools.length - 6}</span>
						)}
					</div>
				)}
			</div>
		</button>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Detail pane
// ─────────────────────────────────────────────────────────────────────────────

function DetailPane({
	tab,
	isLoading,
	error,
	detail,
	selected,
	canWrite,
	mobileOpen,
	onBack,
	onEdit,
	onDelete,
}: {
	tab: Tab;
	isLoading: boolean;
	error: string | undefined;
	detail: SkillDetailResponse | AgentDetailResponse | null;
	selected: SkillSummary | AgentSummary | undefined;
	canWrite: boolean;
	mobileOpen: boolean;
	onBack: () => void;
	onEdit: () => void;
	onDelete: () => void;
}) {
	const isSkills = tab === "skills";
	return (
		<section
			className={cn(
				"flex min-w-0 flex-1 flex-col overflow-hidden bg-paper",
				mobileOpen ? "flex" : "hidden lg:flex",
			)}
		>
			{!selected && !isLoading && (
				<div className="flex flex-1 flex-col items-center justify-center gap-2 text-ink-3">
					{isSkills ? <Sparkles className="h-8 w-8 text-ink-4" /> : <Bot className="h-8 w-8 text-ink-4" />}
					<div className="text-sm">Pick a {isSkills ? "skill" : "agent"} to view details</div>
				</div>
			)}
			{isLoading && (selected || true) && (
				<div className="flex flex-1 items-center justify-center text-ink-3">
					<Loader2 className="h-5 w-5 animate-spin" />
				</div>
			)}
			{!isLoading && !selected && !detail && null}
			{!isLoading && selected && (
				<>
					<div className="flex items-center gap-2 border-b border-line px-4 py-2 lg:hidden">
						<button
							type="button"
							onClick={onBack}
							className="btn-ghost h-7 w-7 p-0"
							aria-label="Back to list"
						>
							<ArrowLeft className="h-4 w-4" />
						</button>
						<span className="meta">Detail</span>
					</div>
					<div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
						<div className="min-w-0 flex-1">
							<div className="flex items-center gap-2">
								{isSkills ? (
									<Sparkles className="h-4 w-4 text-accent" />
								) : (
									<Bot className="h-4 w-4 text-accent" />
								)}
								<h2 className="truncate font-mono text-base font-medium text-ink">
									{selected.name}
								</h2>
								{isSkills ? (
									<>
										<ProviderBadge
											provider={(selected as SkillSummary).provider}
										label={(selected as SkillSummary).providerLabel}
									/>
									<LevelBadge level={(selected as SkillSummary).level} />
								</>
							) : (
									<Badge tone="muted">user</Badge>
								)}
							</div>
							{isSkills && (
								<div className="mt-1 text-2xs text-ink-4 font-mono truncate">
									{(selected as SkillSummary).level === "project"
										? `project — ${(selected as SkillSummary).dirName}`
										: `user — ${(selected as SkillSummary).dirName}`}
									{" · "}{(selected as SkillSummary).skillPath}
								</div>
							)}
							{!isSkills && (
								<div className="mt-1 text-2xs text-ink-4 font-mono truncate">
									{(selected as AgentSummary).fileName} · {(selected as AgentSummary).agentPath}
								</div>
							)}
							{(selected.frontmatter.description ?? "") && (
								<p className="mt-2 text-xs text-ink-2">{selected.frontmatter.description}</p>
							)}
						</div>
						{canWrite && (
							<div className="flex shrink-0 items-center gap-1.5">
								<Button variant="ghost" size="sm" onClick={onEdit} title="Edit">
									<Pencil className="h-3.5 w-3.5" /> Edit
								</Button>
								<Button variant="danger" size="sm" onClick={onDelete} title="Delete">
									<Trash2 className="h-3.5 w-3.5" />
								</Button>
							</div>
						)}
					</div>

					{error && (
						<div className="border-b border-line bg-danger/10 px-4 py-2 text-xs text-danger">
							{error}
						</div>
					)}

					{/* detail body */}
					<div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
						{isSkills && detail && (detail as SkillDetailResponse).files && (detail as SkillDetailResponse).files.length > 0 && (
							<div className="mb-3">
								<div className="meta mb-1">Files</div>
								<div className="flex flex-col gap-0.5">
									{(detail as SkillDetailResponse).files.slice(0, 20).map((f) => (
										<div key={f.relPath} className="flex items-center justify-between gap-2 rounded bg-paper-2 px-2 py-1">
											<span className="truncate font-mono text-2xs text-ink-2">{f.relPath}</span>
											<span className="text-2xs text-ink-4">{f.size !== undefined ? formatBytes(f.size) : "—"}</span>
										</div>
									))}
									{(detail as SkillDetailResponse).files.length > 20 && (
										<div className="text-2xs text-ink-4">+{(detail as SkillDetailResponse).files.length - 20} more</div>
									)}
								</div>
							</div>
						)}
						{isSkills && detail && (
							<TagRow
								label="Triggers"
								values={(detail as SkillDetailResponse).frontmatter.triggers ?? []}
							/>
						)}
						{isSkills && detail && (
							<div className="mt-2">
								<TagRow
									label="Tags"
									values={(detail as SkillDetailResponse).frontmatter.tags ?? []}
								/>
							</div>
						)}
						{!isSkills && detail && (
							<div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
								{(detail as AgentDetailResponse).frontmatter.model && (
									<DefRow k="Model" v={String((detail as AgentDetailResponse).frontmatter.model)} />
								)}
								{(detail as AgentDetailResponse).frontmatter.thinkingLevel && (
									<DefRow k="Thinking" v={String((detail as AgentDetailResponse).frontmatter.thinkingLevel)} />
								)}
								{(detail as AgentDetailResponse).frontmatter.tools && (detail as AgentDetailResponse).frontmatter.tools!.length > 0 && (
									<DefRow k="Tools" v={(detail as AgentDetailResponse).frontmatter.tools!.join(", ")} />
								)}
							</div>
						)}
						<Markdown>{formatBody((detail as SkillDetailResponse | AgentDetailResponse)?.body ?? "")}</Markdown>
					</div>
				</>
			)}
		</section>
	);
}

function DefRow({ k, v }: { k: string; v: React.ReactNode }) {
	return (
		<div className="rounded-md border border-line bg-paper-2 px-2.5 py-1.5">
			<div className="meta">{k}</div>
			<div className="mt-0.5 text-xs text-ink">{v}</div>
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Inspector
// ─────────────────────────────────────────────────────────────────────────────

function CapabilitiesInspector({
	tab,
	total,
	count,
	selectedName,
	selected,
	canWrite,
	onEdit,
	onDelete,
}: {
	tab: Tab;
	total: number;
	count: number;
	selectedName: string | undefined;
	selected: SkillSummary | AgentSummary | undefined;
	canWrite: boolean;
	onEdit: () => void;
	onDelete: () => void;
}) {
	return (
		<aside className="flex h-full flex-col gap-4 overflow-y-auto border-l border-line bg-paper-2/40 p-4">
			<div>
				<div className="meta">{tab === "skills" ? "Skills" : "Agents"}</div>
				<div className="mt-1 text-2xl font-medium text-ink">{total}</div>
				<div className="text-xs text-ink-3">
					{count} shown{count !== total ? ` (${total - count} hidden)` : ""}
				</div>
			</div>

			{selected && (
				<>
					<div className="h-px bg-line" />
					<div>
						<div className="meta">Selected</div>
						<div className="mt-1 font-mono text-sm text-ink">{selected.name}</div>
						{tab === "skills" && (
							<>
								<div className="mt-2 flex items-center gap-2">
									<ProviderBadge provider={(selected as SkillSummary).provider} label={(selected as SkillSummary).providerLabel} />
									<LevelBadge level={(selected as SkillSummary).level} />
								</div>
								<div className="mt-2 font-mono text-2xs text-ink-4 break-all">{(selected as SkillSummary).skillPath}</div>
							</>
						)}
						{tab === "agents" && (
							<div className="mt-2 font-mono text-2xs text-ink-4 break-all">{(selected as AgentSummary).agentPath}</div>
						)}
					</div>
					{canWrite ? (
						<div className="mt-3 flex flex-col gap-2">
							<Button variant="ghost" size="sm" onClick={onEdit}>
								<Pencil className="h-3.5 w-3.5" /> Edit {tab === "skills" ? "skill" : "agent"}
							</Button>
							<Button variant="danger" size="sm" onClick={onDelete}>
								<Trash2 className="h-3.5 w-3.5" /> Delete {tab === "skills" ? "skill" : "agent"}
							</Button>
						</div>
					) : (
						<div className="mt-3 rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink-3">
							Read-only — marketplace-managed skills can't be edited here.
						</div>
					)}
				</>
			)}

			<div className="h-px bg-line" />
			<div>
				<div className="meta">Native user skills</div>
				<div className="mt-1 font-mono text-2xs text-ink-3 break-all">
					&gt; ~/.omp/agent/skills/
				</div>
				<div className="mt-2 font-mono text-2xs text-ink-3 break-all">
					&gt; ~/.omp/agent/agents/
				</div>
			</div>
		</aside>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Empty list
// ─────────────────────────────────────────────────────────────────────────────

function EmptyList({ isSkills, total }: { isSkills: boolean; total: number }) {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-ink-3">
			{isSkills ? <Sparkles className="h-8 w-8 text-ink-4" /> : <Bot className="h-8 w-8 text-ink-4" />}
			<div className="text-sm font-medium text-ink-2">
				{total === 0 ? `No ${isSkills ? "skills" : "agents"} discovered` : `No ${isSkills ? "skills" : "agents"} match the filters`}
			</div>
			<div className="text-xs text-ink-4">
				{isSkills
					? "Drop a SKILL.md into ~/.omp/agent/skills/<name>/, or install a marketplace plugin."
					: "Create an agent persona in the New dialog, or edit ~/.omp/agent/agents/<name>.md directly."}
			</div>
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Create/edit form modal
// ─────────────────────────────────────────────────────────────────────────────

function CapabilityFormModal({
	open,
	kind,
	mode,
	targetId,
	targetSkill,
	targetAgent,
	busy,
	error,
	onClose,
	onSubmit,
}: {
	open: boolean;
	kind: Tab;
	mode: "create" | "edit";
	targetId: string | undefined;
	targetSkill: SkillDetailResponse | null;
	targetAgent: AgentDetailResponse | null;
	busy: boolean;
	error: string | undefined;
	onClose: () => void;
	onSubmit: (input: {
		name: string;
		description?: string;
		model?: string;
		tools?: string[];
		thinkingLevel?: string;
		body?: string;
	}) => Promise<void> | void;
}) {
	const isSkills = kind === "skills";
	const fm = isSkills ? targetSkill?.frontmatter : targetAgent?.frontmatter;
	const existing = isSkills
		? {
				name: targetSkill?.name ?? "",
				description: targetSkill?.frontmatter.description ?? "",
				model: targetSkill?.frontmatter.model ?? "",
				body: targetSkill?.body ?? "",
			}
		: {
				name: targetAgent?.name ?? "",
				description: targetAgent?.frontmatter.description ?? "",
				model: targetAgent?.frontmatter.model ?? "",
				thinkingLevel: targetAgent?.frontmatter.thinkingLevel ?? "",
				tools: (targetAgent?.frontmatter.tools ?? []).join(", "),
				body: targetAgent?.body ?? "",
			};

	const [name, setName] = useState(existing.name);
	const [description, setDescription] = useState(existing.description);
	const [model, setModel] = useState(existing.model ?? "");
	const [thinkingLevel, setThinkingLevel] = useState(!isSkills ? (existing as { thinkingLevel?: string }).thinkingLevel ?? "" : "");
	const [tools, setTools] = useState(!isSkills ? (existing as { tools?: string }).tools ?? "" : "");
	const [body, setBody] = useState(existing.body ?? "");

	// Reset local state when the modal opens for a different target.
	useEffect(() => {
		if (!open) return;
		setName(existing.name);
		setDescription(existing.description);
		setModel(existing.model ?? "");
		if (isSkills) {
			setTools("");
			setThinkingLevel("");
		} else {
			setTools((existing as { tools?: string }).tools ?? "");
			setThinkingLevel((existing as { thinkingLevel?: string }).thinkingLevel ?? "");
		}
		setBody(existing.body ?? "");
	}, [open, targetId, kind]);

	const title = mode === "create"
		? `New ${isSkills ? "skill" : "agent"}`
		: `Edit ${isSkills ? "skill" : "agent"}`;

	const submit = async () => {
		const toolsArr = !isSkills
			? tools.split(",").map((s) => s.trim()).filter(Boolean)
			: undefined;
		await onSubmit({
			name,
			description,
			model,
			tools: toolsArr,
			thinkingLevel: !isSkills ? thinkingLevel : undefined,
			body,
		});
	};

	return (
		<Modal open={open} onClose={onClose} widthClass="max-w-2xl">
			<div className="flex flex-col overflow-hidden">
				<header className="flex items-center justify-between border-b border-line px-4 py-3">
					<h2 className="font-mono text-meta uppercase tracking-meta text-ink">{title}</h2>
					<button type="button" className="btn-ghost h-7 w-7 p-0" onClick={onClose} aria-label="Close">
						<span className="text-xs">✕</span>
					</button>
				</header>
				<div className="max-h-[70vh] overflow-y-auto px-4 py-4">
					{error && (
						<div className="mb-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
							{error}
						</div>
					)}
					<div className="flex flex-col gap-3">
						<label className="flex flex-col gap-1">
							<span className="meta">Name</span>
							<input
								type="text"
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="my-skill"
								className="h-9 rounded-md border border-line bg-paper-2 px-2 font-mono text-xs text-ink outline-none focus:border-accent"
								disabled={busy}
							/>
							<span className="text-2xs text-ink-4">
								Slug — letters, numbers, `.` `_` `-`; starts with a letter or number (max 64).
							</span>
						</label>
						<label className="flex flex-col gap-1">
							<span className="meta">Description</span>
							<textarea
								value={description}
								onChange={(e) => setDescription(e.target.value)}
								placeholder="One-line description shown in the list"
								rows={2}
								className="rounded-md border border-line bg-paper-2 px-2 py-1.5 text-xs text-ink outline-none focus:border-accent"
								disabled={busy}
							/>
						</label>
						{!isSkills && (
							<label className="flex flex-col gap-1">
								<span className="meta">Tools</span>
								<input
									type="text"
									value={tools}
									onChange={(e) => setTools(e.target.value)}
									placeholder="read, bash, edit"
									className="h-9 rounded-md border border-line bg-paper-2 px-2 font-mono text-xs text-ink outline-none focus:border-accent"
									disabled={busy}
								/>
								<span className="text-2xs text-ink-4">Comma-separated. Empty = SDK decides.</span>
							</label>
						)}
						<div className="grid grid-cols-2 gap-3">
							<label className="flex flex-col gap-1">
								<span className="meta">Model</span>
								<input
									type="text"
									value={model}
									onChange={(e) => setModel(e.target.value)}
									placeholder="openai/gpt-5"
									className="h-9 rounded-md border border-line bg-paper-2 px-2 font-mono text-xs text-ink outline-none focus:border-accent"
									disabled={busy}
								/>
							</label>
							{!isSkills && (
								<label className="flex flex-col gap-1">
									<span className="meta">Thinking</span>
									<input
										type="text"
										value={thinkingLevel}
										onChange={(e) => setThinkingLevel(e.target.value)}
										placeholder="medium"
										className="h-9 rounded-md border border-line bg-paper-2 px-2 font-mono text-xs text-ink outline-none focus:border-accent"
										disabled={busy}
									/>
								</label>
							)}
						</div>
						<label className="flex flex-col gap-1">
							<span className="meta">Body (markdown)</span>
							<textarea
								value={body}
								onChange={(e) => setBody(e.target.value)}
								placeholder={isSkills ? "Skill instructions — what the agent should do…" : "Persona instructions — how the agent should behave…"}
								rows={10}
								className="rounded-md border border-line bg-paper-2 px-2 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
								disabled={busy}
							/>
						</label>
					</div>
				</div>
				<footer className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
					<Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
					<Button variant="primary" onClick={submit} disabled={busy}>
						{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
						{mode === "create" ? "Create" : "Save"} {isSkills ? "skill" : "agent"}
					</Button>
				</footer>
			</div>
		</Modal>
	);
}
