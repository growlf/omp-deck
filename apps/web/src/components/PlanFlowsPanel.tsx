import { useCallback, useEffect, useMemo, useState } from "react";
import {
	Check,
	ChevronDown,
	ChevronUp,
	Circle,
	FileText,
	Handshake,
	Trash2,
	X,
} from "lucide-react";

import type {
	PlanFlow,
	PlanFlowDetail,
	PlanFlowStatus,
} from "@omp-deck/protocol";
import { useStore } from "@/lib/store";
import { planFlowsApi } from "@/lib/plan-flows-api";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<PlanFlowStatus, string> = {
	options: "Review",
	consensus: "Consensus",
	"awaiting-approval": "Awaiting approval",
	approved: "Approved",
	executing: "Executing",
	done: "Done",
	rejected: "Rejected",
};

const STATUS_TONE: Record<PlanFlowStatus, string> = {
	options: "text-sky-600 border-sky-400 bg-sky-400/10",
	consensus: "text-sky-600 border-sky-400 bg-sky-400/10",
	"awaiting-approval": "text-amber-600 border-amber-400 bg-amber-400/10",
	approved: "text-emerald-700 border-emerald-500 bg-emerald-500/10",
	executing: "text-violet-700 border-violet-400 bg-violet-400/10",
	done: "text-emerald-700 border-emerald-500 bg-emerald-500/10",
	rejected: "text-red-700 border-red-400 bg-red-400/10",
};

function StatusBadge({ status }: { status: PlanFlowStatus }) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-2xs uppercase tracking-meta",
				STATUS_TONE[status],
			)}
		>
			<Circle className="h-2 w-2" aria-hidden />
			{STATUS_LABEL[status]}
		</span>
	);
}

function timeAgo(iso: string): string {
	const then = new Date(iso).getTime();
	if (Number.isNaN(then)) return "";
	const ms = Date.now() - then;
	if (ms < 60_000) return "just now";
	if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m ago`;
	if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)}h ago`;
	return `${Math.round(ms / 86_400_000)}d ago`;
}

export function PlanFlowsPanel() {
	const counter = useStore((s) => s.planFlowsChangeCounter);
	const [flows, setFlows] = useState<PlanFlow[] | null>(null);
	const [openId, setOpenId] = useState<string | null>(null);
	const [detail, setDetail] = useState<PlanFlowDetail | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [expanded, setExpanded] = useState(false);

	// Create-flow form state
	const [newTitle, setNewTitle] = useState("");
	const [newPrompt, setNewPrompt] = useState("");

	// Pair/checkpoint form state
	const [workName, setWorkName] = useState("");
	const [watcherName, setWatcherName] = useState("");
	const [cpBy, setCpBy] = useState<"work" | "watcher">("work");
	const [cpKind, setCpKind] = useState<"on-track" | "documented" | "tests-written" | "tests-run" | "guide">("on-track");
	const [cpDetail, setCpDetail] = useState("");

	const refresh = useCallback(async () => {
		try {
			const resp = await planFlowsApi.list();
			setFlows(resp.flows);
			setError(null);
		} catch (e) {
			setError(String(e));
		}
	}, []);

	// Initial load + refresh on any server broadcast of plan_flow_updated.
	useEffect(() => {
		void refresh();
	}, [refresh]);
	useEffect(() => {
		if (counter === 0) return;
		void refresh();
		if (openId) void loadDetail(openId);
	}, [counter, openId, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

	const openFlow = useMemo(() => openId, [openId]);
	const loadDetail = useCallback(
		async (id: string) => {
			try {
				const d = await planFlowsApi.get(id);
				setDetail(d);
			} catch (e) {
				setError(String(e));
			}
		},
		[openFlow],
	);

	useEffect(() => {
		if (openId) void loadDetail(openId);
		else setDetail(null);
	}, [openId, loadDetail]);

	// If the open flow disappears from the list (deleted), collapse it.
	useEffect(() => {
		if (flows && openId && !flows.find((f) => f.id === openId)) {
			setOpenId(null);
		}
	}, [flows, openId]);

	async function handleCreate() {
		const title = newTitle.trim();
		if (!title) return;
		try {
			const flow = await planFlowsApi.create({
				title,
				basePrompt: newPrompt.trim() || undefined,
			});
			setNewTitle("");
			setNewPrompt("");
			setExpanded(true);
			setOpenId(flow.id);
			await refresh();
		} catch (e) {
			setError(String(e));
		}
	}

	async function handleReject(id: string) {
		try {
			await planFlowsApi.reject(id, { reason: "Rejected from deck" });
			await refresh();
			if (openId === id) await loadDetail(id);
		} catch (e) {
			setError(String(e));
		}
	}

	async function handleApprove(id: string) {
		try {
			await planFlowsApi.approve(id);
			await refresh();
			if (openId === id) await loadDetail(id);
		} catch (e) {
			setError(String(e));
		}
	}

	async function handlePair(id: string) {
		const work = workName.trim();
		const watcher = watcherName.trim();
		if (!work || !watcher) return;
		try {
			await planFlowsApi.startPair(id, {
				work: { name: work },
				watcher: { name: watcher },
			});
			setWorkName("");
			setWatcherName("");
			await refresh();
			if (openId === id) await loadDetail(id);
		} catch (e) {
			setError(String(e));
		}
	}

	async function handleCheckpoint(id: string) {
		try {
			await planFlowsApi.addCheckpoint(id, {
				by: cpBy,
				kind: cpKind,
				detail: cpDetail.trim() || undefined,
			});
			setCpDetail("");
			await refresh();
			if (openId === id) await loadDetail(id);
		} catch (e) {
			setError(String(e));
		}
	}

	async function handleDone(id: string) {
		try {
			await planFlowsApi.done(id);
			await refresh();
			if (openId === id) await loadDetail(id);
		} catch (e) {
			setError(String(e));
		}
	}

	const activeFlows = (flows ?? []).filter(
		(f) => f.status !== "done" && f.status !== "rejected",
	);
	const doneFlows = (flows ?? []).filter(
		(f) => f.status === "done" || f.status === "rejected",
	);

	const nothingToShow = flows === null || flows.length === 0;

	return (
		<section
			aria-label="Plan flows"
			className="rounded-lg border border-line bg-canvas/60"
		>
			<header className="flex items-center justify-between gap-2 px-3 py-2">
				<button
					type="button"
					className="flex items-center gap-2"
					onClick={() => setExpanded((v) => !v)}
					aria-expanded={expanded}
				>
					<FileText className="h-3.5 w-3.5 text-ink-3" aria-hidden />
					<span className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Plan flows
					</span>
					{flows && flows.length > 0 ? (
						<span className="rounded border border-line px-1.5 py-0.5 font-mono text-2xs text-ink-3">
							{activeFlows.length} active · {doneFlows.length} done
						</span>
					) : null}
					{expanded ? (
						<ChevronUp className="h-3 w-3 text-ink-3" aria-hidden />
					) : (
						<ChevronDown className="h-3 w-3 text-ink-3" aria-hidden />
					)}
				</button>
			</header>

			{error ? (
				<p role="alert" className="border-t border-line px-3 py-1.5 font-mono text-2xs text-red-700">
					{error}
				</p>
			) : null}

			{expanded ? (
				<div className="border-t border-line px-3 py-2">
					{/* Create form */}
					<form
						className="mb-2 flex flex-col gap-2 sm:flex-row"
						onSubmit={(e) => {
							e.preventDefault();
							void handleCreate();
						}}
					>
						<input
							type="text"
							value={newTitle}
							onChange={(e) => setNewTitle(e.target.value)}
							placeholder="Plan flow title"
							aria-label="Plan flow title"
							className="min-w-0 flex-1 rounded border border-line bg-canvas px-2 py-1.5 text-xs outline-none"
						/>
						<input
							type="text"
							value={newPrompt}
							onChange={(e) => setNewPrompt(e.target.value)}
							placeholder="Base prompt (optional)"
							aria-label="Base prompt"
							className="min-w-0 flex-1 rounded border border-line bg-canvas px-2 py-1.5 text-xs outline-none"
						/>
						<button
							type="submit"
							disabled={!newTitle.trim()}
							className="rounded bg-accent px-3 py-1.5 font-mono text-2xs uppercase tracking-meta text-canvas disabled:opacity-50"
						>
							New flow
						</button>
					</form>

					{nothingToShow ? (
						<p className="py-2 text-center font-mono text-2xs text-ink-3">
							No plan flows yet. Create one above, or have an agent post a review.
						</p>
					) : null}

					<ul className="flex flex-col gap-1.5">
						{activeFlows.map((f) => (
							<li
								key={f.id}
								className="rounded border border-line px-2 py-1.5"
							>
								<button
									type="button"
									onClick={() => setOpenId(openId === f.id ? null : f.id)}
									className="flex w-full items-center justify-between gap-2 text-left"
								>
									<span className="min-w-0">
										<span className="block truncate text-xs font-medium text-ink-1">
											{f.title}
										</span>
										<span className="mt-0.5 block font-mono text-2xs text-ink-3">
											{f.optionCount} option{f.optionCount === 1 ? "" : "s"}
											{f.majorityOption ? ` · majority: ${f.majorityOption}` : ""}
											{" · "}
											{timeAgo(f.updatedAt)}
										</span>
									</span>
									<StatusBadge status={f.status} />
								</button>
								{openId === f.id && detail ? (
									<div className="mt-2 border-t border-line pt-2">
										{renderDetail(detail, {
											onApprove: handleApprove,
											onReject: handleReject,
											onPair: handlePair,
											onCheckpoint: handleCheckpoint,
											onDone: handleDone,
											workName,
											setWorkName,
											watcherName,
											setWatcherName,
											cpBy,
											setCpBy,
											cpKind,
											setCpKind,
											cpDetail,
											setCpDetail,
										})}
									</div>
								) : null}
							</li>
						))}

						{doneFlows.map((f) => (
							<li key={f.id} className="rounded border border-line px-2 py-1.5 opacity-60">
								<button
									type="button"
									onClick={() => setOpenId(openId === f.id ? null : f.id)}
									className="flex w-full items-center justify-between gap-2 text-left"
								>
									<span className="min-w-0">
										<span className="block truncate text-xs font-medium text-ink-1">
											{f.title}
										</span>
										<span className="mt-0.5 block font-mono text-2xs text-ink-3">
											{f.optionCount} option{f.optionCount === 1 ? "" : "s"}
											· {timeAgo(f.updatedAt)}
										</span>
									</span>
									<StatusBadge status={f.status} />
								</button>
								{openId === f.id && detail ? (
									<div className="mt-2 border-t border-line pt-2">
										{renderDetail(detail, {
											onApprove: handleApprove,
											onReject: handleReject,
											onPair: handlePair,
											onCheckpoint: handleCheckpoint,
											onDone: handleDone,
											workName,
											setWorkName,
											watcherName,
											setWatcherName,
											cpBy,
											setCpBy,
											cpKind,
											setCpKind,
											cpDetail,
											setCpDetail,
										})}
									</div>
								) : null}
							</li>
						))}
					</ul>

					{nothingToShow ? null : (
						<p className="mt-1 font-mono text-2xs text-ink-3">
							Actions: approve → start pair → checkpoint → done. Review/consensus are posted
							by the agent layer; the deck gates the flow.
						</p>
					)}
				</div>
			) : null}
		</section>
	);
}

function renderDetail(
	detail: PlanFlowDetail,
	handleRender: {
		onApprove: (id: string) => Promise<void>;
		onReject: (id: string) => Promise<void>;
		onPair: (id: string) => Promise<void>;
		onCheckpoint: (id: string) => Promise<void>;
		onDone: (id: string) => Promise<void>;
		workName: string;
		setWorkName: (v: string) => void;
		watcherName: string;
		setWatcherName: (v: string) => void;
		cpBy: "work" | "watcher";
		setCpBy: (v: "work" | "watcher") => void;
		cpKind: "on-track" | "documented" | "tests-written" | "tests-run" | "guide";
		setCpKind: (v: "on-track" | "documented" | "tests-written" | "tests-run" | "guide") => void;
		cpDetail: string;
		setCpDetail: (v: string) => void;
	},
) {
	const { flow, options, submissions, checkpoints, consensusValid, majorityOption } = detail;
	const reviewSubs = submissions.filter((s) => s.phase === "review");
	const consensusSubs = submissions.filter((s) => s.phase === "consensus");

	return (
		<div className="flex flex-col gap-2 text-xs">
			{flow.basePrompt ? (
				<p className="border-l-2 border-line pl-2 text-2xs leading-relaxed text-ink-2">
					{flow.basePrompt}
				</p>
			) : null}

			{options.length > 0 ? (
				<div>
					<p className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Options ({options.length})
					</p>
					<ul className="mt-1 flex flex-col gap-0.5">
						{options.map((o) => (
							<li
								key={o.title}
								className={cn(
									"flex items-start gap-1.5",
									 majorityOption?.toLowerCase() === o.title.toLowerCase()
										? "text-ink-1"
										: "text-ink-2",
								)}
							>
								<span aria-hidden>
									{majorityOption?.toLowerCase() === o.title.toLowerCase()
										? "✅"
										: "·"}
								</span>
								<span className="min-w-0">
									<span className="font-medium">{o.title}</span>
									<span className="ml-1 font-mono text-2xs text-ink-3">
										{o.votes} {o.votes === 1 ? "vote" : "votes"} · {o.lenses.join(", ")}
									</span>
									{o.summary ? (
										<span className="mt-0.5 block font-mono text-2xs text-ink-3">
											{o.summary}
										</span>
									) : null}
								</span>
							</li>
						))}
					</ul>
				</div>
			) : null}

			{consensusSubs.length > 0 ? (
				<div>
					<p className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Consensus ({consensusSubs.length}) {consensusValid ? "— valid" : "— invalid / tie"}
					</p>
					<ul className="mt-1 flex flex-col gap-0.5">
						{consensusSubs.map((s) => (
							<li key={s.id} className="flex items-start gap-1.5 text-2xs">
								<span className="font-mono text-ink-3">{s.lens}</span>
								<span>
									{s.selectedOption}
									{s.summary ? (
										<span className="ml-1 text-ink-3">— {s.summary}</span>
									) : null}
								</span>
							</li>
						))}
					</ul>
				</div>
			) : null}

			{flow.workOwner || flow.watcherOwner ? (
				<p className="flex flex-wrap items-center gap-1 font-mono text-2xs text-ink-3">
					<Handshake className="h-3 w-3" aria-hidden />
					{flow.workOwner ? `Work: ${flow.workOwner}` : null}
					{flow.workOwner && flow.watcherOwner ? " · " : null}
					{flow.watcherOwner ? `Watcher: ${flow.watcherOwner}` : null}
				</p>
			) : null}

			{checkpoints.length > 0 ? (
				<div>
					<p className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Checkpoints ({checkpoints.length})
					</p>
					<ul className="mt-1 flex flex-col gap-0.5">
						{checkpoints.map((c) => (
							<li key={c.id} className="flex items-baseline gap-2 text-2xs">
								<span
									className={cn(
										"rounded border px-1 py-0.5 font-mono uppercase tracking-meta",
										c.by === "work"
											? "border-emerald-400 text-emerald-700"
											: "border-sky-400 text-sky-700",
									)}
								>
									{c.by}
								</span>
								<span className="font-mono text-ink-2">{c.kind}</span>
								{c.detail ? <span className="text-ink-3">{c.detail}</span> : null}
								<span className="ml-auto text-2xs text-ink-3">{timeAgo(c.createdAt)}</span>
							</li>
						))}
					</ul>
				</div>
			) : null}

			{flow.status === "awaiting-approval" ? (
				<div className="flex flex-wrap items-center gap-2">
					{consensusValid ? (
						<button
							type="button"
							onClick={() => void handleRender.onApprove(flow.id)}
							className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 font-mono text-2xs uppercase tracking-meta text-canvas"
						>
							<Check className="h-3 w-3" aria-hidden />
							Approve
						</button>
					) : (
						<span className="font-mono text-2xs text-amber-700">
							Consensus invalid (tie or incomplete) — cannot approve. Ask the consensus layer to re-run.
						</span>
					)}
					<button
						type="button"
						onClick={() => void handleRender.onReject(flow.id)}
						className="inline-flex items-center gap-1 rounded border border-red-400 px-3 py-1 font-mono text-2xs uppercase tracking-meta text-red-700"
					>
						<X className="h-3 w-3" aria-hidden />
						Reject
					</button>
				</div>
			) : null}

			{flow.status === "approved" ? (
				<div className="flex flex-col gap-1.5">
					<p className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Start pair execution
					</p>
					<div className="flex flex-wrap items-center gap-1.5">
						<input
							type="text"
							value={handleRender.workName}
							onChange={(e) => handleRender.setWorkName(e.target.value)}
							placeholder="Work agent id"
							aria-label="Work agent id"
							className="min-w-24 flex-1 rounded border border-line bg-canvas px-2 py-1 text-xs outline-none"
						/>
						<input
							type="text"
							value={handleRender.watcherName}
							onChange={(e) => handleRender.setWatcherName(e.target.value)}
							placeholder="Watcher agent id"
							aria-label="Watcher agent id"
							className="min-w-24 flex-1 rounded border border-line bg-canvas px-2 py-1 text-xs outline-none"
						/>
						<button
							type="button"
							onClick={() => void handleRender.onPair(flow.id)}
							disabled={!handleRender.workName.trim() || !handleRender.watcherName.trim()}
							className="rounded bg-violet-600 px-3 py-1 font-mono text-2xs uppercase tracking-meta text-canvas disabled:opacity-50"
						>
							Start pair
						</button>
					</div>
				</div>
			) : null}

			{flow.status === "executing" ? (
				<div className="flex flex-col gap-1.5">
					<p className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Add checkpoint
					</p>
					<div className="flex flex-wrap items-center gap-1.5">
						<select
							value={handleRender.cpBy}
							onChange={(e) => handleRender.setCpBy(e.target.value as "work" | "watcher")}
							aria-label="Checkpoint by"
							className="rounded border border-line bg-canvas px-2 py-1 text-xs outline-none"
						>
							<option value="work">work</option>
							<option value="watcher">watcher</option>
						</select>
						<select
							value={handleRender.cpKind}
							onChange={(e) =>
								handleRender.setCpKind(
									e.target.value as "on-track" | "documented" | "tests-written" | "tests-run" | "guide",
								)
							}
							aria-label="Checkpoint kind"
							className="rounded border border-line bg-canvas px-2 py-1 text-xs outline-none"
						>
							{(["on-track", "documented", "tests-written", "tests-run", "guide"] as const).map((k) => (
								<option key={k} value={k}>
									{k}
								</option>
							))}
						</select>
						<input
							type="text"
							value={handleRender.cpDetail}
							onChange={(e) => handleRender.setCpDetail(e.target.value)}
							placeholder="Note (optional)"
							aria-label="Checkpoint note"
							className="min-w-32 flex-1 rounded border border-line bg-canvas px-2 py-1 text-xs outline-none"
						/>
						<button
							type="button"
							onClick={() => void handleRender.onCheckpoint(flow.id)}
							className="rounded border border-line bg-canvas px-3 py-1 font-mono text-2xs uppercase tracking-meta text-ink-2"
						>
							Add checkpoint
						</button>
						<button
							type="button"
							onClick={() => void handleRender.onDone(flow.id)}
							className="rounded border border-green-600 bg-green-600 px-3 py-1 font-mono text-2xs uppercase tracking-meta text-canvas"
						>
							Mark done
						</button>
					</div>
				</div>
			) : null}

			{flow.status === "rejected" && flow.rejectionReason ? (
				<p className="mt-1 font-mono text-2xs text-red-700">
					Rejected: {flow.rejectionReason}
				</p>
			) : null}

			{reviewSubs.length > 0 && consensusSubs.length === 0 && flow.status !== "done" && flow.status !== "rejected" ? (
				<div className="flex items-center justify-between gap-2">
					<p className="font-mono text-2xs text-ink-3">
						Reviews are awaiting the consensus layer.
					</p>
					<button
						type="button"
						onClick={() => void handleRender.onReject(flow.id)}
						className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 font-mono text-2xs uppercase tracking-meta text-red-700"
					>
						<Trash2 className="h-3 w-3" aria-hidden />
						Reject
					</button>
				</div>
			) : null}

			{reviewSubs.length > 0 ? (
				<div className="max-h-32 overflow-y-auto">
					<p className="font-mono text-2xs uppercase tracking-meta text-ink-3">
						Reviews ({reviewSubs.length})
					</p>
					<ul className="mt-1 flex flex-col gap-0.5">
						{reviewSubs.map((s) => (
							<li key={s.id} className="flex items-start gap-2 text-2xs">
								<span className="font-mono text-ink-3">{s.lens}</span>
								<span>
									{s.option}
									{s.summary ? <span className="ml-1 text-ink-3">— {s.summary}</span> : null}
								</span>
							</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
}
