import { useEffect, useState } from "react";
import { FileQuestion, Loader2, Map as MapIcon } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import type { RoadmapResponse } from "@omp-deck/protocol";

import { Layout } from "@/components/Layout";
import { roadmapApi } from "@/lib/roadmap-api";

/**
 * /roadmap — read-only rendering of the repo-root ROADMAP.md.
 *
 * The roadmap is a single markdown file, not a store or editor: the service
 * re-reads it on every request and the view just renders it. Missing file is
 * a state, not an error — an empty state explains what to do.
 */
export function RoadmapView() {
	const [data, setData] = useState<RoadmapResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const r = await roadmapApi.get();
				if (!cancelled) {
					setData(r);
					setError(null);
				}
			} catch (err) {
				if (!cancelled) setError(String(err));
			} finally {
				if (!cancelled) setLoading(false);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [attempt]);

	if (loading) {
		return (
			<Layout
				sidebar={null}
				inspector={null}
				main={
					<div className="flex h-full flex-col items-center justify-center text-ink-3">
						<Loader2 className="h-5 w-5 animate-spin" />
						<div className="mt-2 text-sm">Loading roadmap…</div>
					</div>
				}
			/>
		);
	}

	const panel = (
		<div className="flex h-full min-h-0 flex-col">
			<header className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-paper px-3">
				<MapIcon className="h-4 w-4 text-accent" aria-hidden="true" />
				<div className="meta">Roadmap</div>
				<div className="min-w-0 truncate font-mono text-xs text-ink-3">
					{data?.absolutePath ?? ""}
					{data?.mtime ? ` · ${new Date(data.mtime).toLocaleString()}` : ""}
				</div>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto">
				{error ? (
					<div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
						<FileQuestion className="h-6 w-6 text-ink-4" />
						<div className="mt-3 text-sm text-ink-2">Could not load the roadmap</div>
						<div className="mt-1 max-w-sm font-mono text-xs text-ink-3">{error}</div>
						<button
							type="button"
							onClick={() => {
								setLoading(true);
								setAttempt((n) => n + 1);
							}}
							className="btn-ghost mt-4 text-xs"
						>
							Retry
						</button>
					</div>
				) : data && data.exists ? (
					<div className="markdown mx-auto max-w-3xl px-6 py-6">
						<ReactMarkdown
							remarkPlugins={[remarkGfm]}
							rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
						>
							{data.body}
						</ReactMarkdown>
					</div>
				) : (
					<div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
						<FileQuestion className="h-6 w-6 text-ink-4" />
						<div className="mt-3 text-sm text-ink-2">No roadmap file found</div>
						<div className="mt-1 max-w-sm text-xs text-ink-3">
							Expected <span className="font-mono text-ink-2">{data?.absolutePath}</span>. Create it
							in the repo root, or set{" "}
							<span className="font-mono text-ink-2">OMP_DECK_ROADMAP_PATH</span> to point at it.
						</div>
					</div>
				)}
			</div>
		</div>
	);

	return (
		<Layout sidebar={null} inspector={null} main={panel} />
	);
}
