import { useEffect, useRef, useState } from "react";
import { useStore, selectActiveSession } from "@/lib/store";
import { api } from "@/lib/api";
import { Eye, LogIn } from "lucide-react";
import type { SessionUi } from "@/lib/types";
import { ChatHeader } from "./chat/ChatHeader";
import { SessionPicker } from "./chat/SessionPicker";
import { UserMessage } from "./messages/UserMessage";
import { AssistantMessage } from "./messages/AssistantMessage";
import { Notice } from "./messages/Notice";
import { CompactionLine } from "./messages/CompactionLine";
import { TtsrLine } from "./messages/TtsrLine";
import { IrcLine } from "./messages/IrcLine";
import { QueuedMessage } from "./messages/QueuedMessage";
import { LazyImage } from "./messages/LazyImage";
import { Markdown } from "@/lib/markdown";
import { PlanApproval } from "./messages/PlanApproval";
import { PlanFlowsPanel } from "./PlanFlowsPanel";

export function Chat() {
	const session = useStore(selectActiveSession);
	const takeOverSession = useStore((s) => s.takeOverSession);
	const scrollRef = useRef<HTMLDivElement>(null);
	const stickyRef = useRef(true);

	const messages = session?.messages ?? [];
	const toolCalls = session?.toolCalls ?? {};
	const queuedPrompts = session?.queuedPrompts ?? [];
	const optimisticBubble = session?.optimisticBubble ?? null;
	const statusLabel =
		session?.status === "streaming"
			? "working…"
			: session?.status === "compacting"
				? "compacting…"
				: session?.status === "retrying"
					? "retrying…"
					: null;

	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		if (stickyRef.current) {
			el.scrollTop = el.scrollHeight;
		}
	}, [messages, toolCalls, queuedPrompts, optimisticBubble, statusLabel]);

	function handleScroll(): void {
		const el = scrollRef.current;
		if (!el) return;
		const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
		stickyRef.current = fromBottom < 100;
	}

	// No active session — show the picker as the main pane instead of a
	// dead-end "go to sidebar" message.
	if (!session) {
		return <SessionPicker />;
	}

	return (
		<div className="flex h-full min-h-0 flex-col">
			<ChatHeader />
			{session.external === true ? (
				<WatchBanner session={session} takeOverSession={takeOverSession} />
			) : null}
			<div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto">
				<div className="mx-auto flex max-w-[760px] flex-col gap-7 px-6 py-10">
					{messages.length === 0 ? (
						<div className="text-center font-mono text-2xs uppercase tracking-meta text-ink-3">
							Empty session — send a prompt below.
						</div>
					) : null}

					{messages.map((m) => {
						switch (m.role) {
							case "user":
								return <UserMessage key={m.id} msg={m} />;
							case "assistant":
								return <AssistantMessage key={m.id} msg={m} toolCalls={toolCalls} />;
							case "notice":
								return <Notice key={m.id} msg={m} />;
							case "compaction":
								return <CompactionLine key={m.id} msg={m} />;
							case "ttsr":
								return <TtsrLine key={m.id} msg={m} />;
							case "irc":
								return <IrcLine key={m.id} msg={m} />;
							default:
								return null;
						}
					})}

					{optimisticBubble ? (
						<div className="msg-row space-y-1.5 border-l-2 border-dashed border-line pl-3">
							<div className="meta">
								you
								{optimisticBubble.kind === "steer" ? (
									<span className="ml-1.5 text-thinking">· steering the current turn…</span>
								) : (
									<span className="ml-1.5 text-ink-3">· sending…</span>
								)}
							</div>
							{optimisticBubble.images && optimisticBubble.images.length > 0 ? (
								<div className="flex flex-wrap gap-1.5">
									{optimisticBubble.images.map((img, i) => (
										<LazyImage
											key={i}
											src={`data:${img.mimeType};base64,${img.data}`}
											alt={`pasted ${i + 1}`}
											className="h-28 w-28 overflow-hidden rounded border border-line"
											imgClassName="block h-full w-full object-cover"
										/>
									))}
								</div>
							) : null}
							{optimisticBubble.text ? <Markdown>{optimisticBubble.text}</Markdown> : null}
						</div>
					) : null}

					{queuedPrompts.map((q) => (
						<QueuedMessage key={q.id} msg={q} />
					))}

					{statusLabel ? (
						<div
							role="status"
							aria-live="polite"
							className="font-mono text-2xs uppercase tracking-meta text-ink-3"
						>
							{statusLabel}
						</div>
					) : null}

					{session.pendingPlanApproval ? (
						<PlanApproval session={session} />
					) : null}
					<PlanFlowsPanel />
				</div>
			</div>
		</div>
	);
}

/**
 * Banner shown when the active session is tailer-backed (an external omp
 * process owns the file). Polls the kernel lease probe every 2s and offers a
 * Take over button — enabled only once the file is free.
 */
export function WatchBanner({
	session,
	takeOverSession,
}: {
	session: SessionUi;
	takeOverSession: (opts: { cwd: string; resumeFromPath?: string }) => Promise<string>;
}) {
	const [lease, setLease] = useState<boolean | null | undefined>(undefined);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let cancelled = false;
		async function probe(): Promise<void> {
			try {
				const resp = await api.sessionLease(session.sessionId);
				if (!cancelled) setLease(resp.live);
			} catch {
				// Keep the last known state — transient probe failure must not
				// yank the banner into a misleading "free" state.
			}
		}
		void probe();
		const t = setInterval(probe, 2000);
		return () => {
			cancelled = true;
			clearInterval(t);
		};
	}, [session.sessionId]);

	async function handleTakeOver(): Promise<void> {
		const file = session.sessionFile;
		if (!file) {
			console.warn("WatchBanner.handleTakeOver: session has no file — nothing to take over", { id: session.sessionId });
			return;
		}
		setBusy(true);
		try {
			await takeOverSession({ cwd: session.cwd, resumeFromPath: file });
		} catch (err) {
			console.error(err);
			alert(`Failed to take over session: ${String(err)}`);
		} finally {
			setBusy(false);
		}
	}

	const live = lease === true;
	const unknown = lease === null || lease === undefined;

	return (
		<div
			className="flex flex-wrap items-center gap-3 border-b border-line bg-paper-2 px-4 py-2"
			role="status"
			aria-live="polite"
		>
			<Eye className="h-4 w-4 shrink-0 text-ink-3" />
			<div className="min-w-0 flex-1">
				<div className="text-xs text-ink">
					Watching live session — read-only
					{live ? (
						<span className="ml-2 font-mono text-2xs uppercase tracking-meta text-warning">
							live
						</span>
					) : null}
				</div>
				<div className="truncate font-mono text-2xs text-ink-3">
					{unknown
						? "Owner unknown — take over may fall back to watch mode."
						: live
							? "An external omp process owns this file. Take over once it exits."
							: "The file is free — take over to own the session deck-side."}
				</div>
			</div>
			<button
				type="button"
				disabled={live || busy}
				onClick={() => void handleTakeOver()}
				title={
					live
						? "Session is live — take over once the external process exits"
						: "Take over — own the session deck-side"
				}
				className="flex shrink-0 items-center gap-1.5 rounded border border-line px-2 py-1 text-2xs text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink-2"
			>
				<LogIn className="h-3 w-3" />
				{busy ? "Taking over…" : "Take over"}
			</button>
		</div>
	);
}
