/**
 * Configuration check — advisory, read-only screen. Validates the deck's
 * existing settings (KB, providers, start.md, skills) and shows per-item
 * status with remedy hints. Per-row decisions ("Accept" / "Review") are
 * in-memory acknowledgements only; nothing is written back except the
 * onboarding-complete flag below.
 *
 * Routed from the first-run gate when `configExists` is true (i.e. the
 * deck is already configured out-of-band but the onboarding flag was
 * never written), and from Settings via "Run configuration check".
 * Whichever button the user takes to leave the screen, the onboarding
 * flag is written (skipped: true) — otherwise the gate would trap them
 * on every load.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Circle, Loader2, RefreshCw, ShieldCheck, X } from "lucide-react";

import type { ConfigCheckItem, ConfigCheckResult } from "@omp-deck/protocol";

import { configCheckApi } from "@/lib/config-check-api";
import { onboardingApi } from "@/lib/onboarding-api";
import { cn } from "@/lib/utils";

function StatusBadge({ status }: { status: ConfigCheckItem["status"] }) {
	if (status === "ok") {
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
				<CheckCircle2 className="h-3.5 w-3.5" /> ok
			</span>
		);
	}
	if (status === "warn") {
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">
				<AlertTriangle className="h-3.5 w-3.5" /> warning
			</span>
		);
	}
	return (
		<span className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700">
			<AlertTriangle className="h-3.5 w-3.5" /> problem
		</span>
	);
}

export function ConfigCheckView() {
	const navigate = useNavigate();
	const [result, setResult] = useState<ConfigCheckResult | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [accepted, setAccepted] = useState<Record<string, boolean>>({});
	const [reviewing, setReviewing] = useState<Record<string, boolean>>({});
	const [completing, setCompleting] = useState(false);
	const [completeError, setCompleteError] = useState<string | null>(null);

	async function load(): Promise<void> {
		setLoading(true);
		try {
			setResult(await configCheckApi.check());
			setError(null);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void load();
	}, []);

	function toggleAccept(id: string): void {
		setAccepted((prev) => ({ ...prev, [id]: !prev[id] }));
		setReviewing((prev) => ({ ...prev, [id]: false }));
	}
	function toggleReview(id: string): void {
		setReviewing((prev) => ({ ...prev, [id]: !prev[id] }));
		setAccepted((prev) => ({ ...prev, [id]: false }));
	}

	// Leave the screen with the flag written — the gate routes configured
	// decks here once, and without this the same screen would trap the
	// user on every load. `skipped: true` records that the wizard was
	// bypassed by the first-run gate; it matches OnboardingView's skip.
	async function finishAndExit(): Promise<void> {
		if (completing) return;
		setCompleting(true);
		setCompleteError(null);
		try {
			await onboardingApi.complete(true);
			localStorage.setItem("omp-deck:onboarding-skip-toast-pending", "1");
			navigate("/");
		} catch (err) {
			setCompleteError(err instanceof Error ? err.message : String(err));
			setCompleting(false);
		}
	}

	if (loading && !result) {
		return (
			<div className="flex h-screen items-center justify-center bg-paper">
				<Loader2 className="h-6 w-6 animate-spin text-ink-3" />
			</div>
		);
	}

	if (error && !result) {
		return (
			<div className="flex h-screen flex-col items-center justify-center gap-3 bg-paper">
				<div className="max-w-md rounded border border-danger/40 bg-danger/5 p-4 text-sm text-danger">
					Configuration check failed to load: {error}
				</div>
				<button
					type="button"
					onClick={() => void load()}
					className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink"
				>
					<RefreshCw className="h-3.5 w-3.5" /> Try again
				</button>
			</div>
		);
	}

	if (!result) {
		return null;
	}

	const items = result.items;
	const okCount = items.filter((i) => i.status === "ok").length;
	const flagCount = items.filter((i) => i.status !== "ok").length;

	return (
		<div className="flex h-screen flex-col bg-paper">
			<header className="flex items-center justify-between border-b border-line px-6 py-3">
				<div className="flex items-center gap-3">
					<div className="meta text-ink-3">omp·deck · configuration check</div>
					{result.verdict === "issues" ? (
						<span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">
							<AlertTriangle className="h-3 w-3" /> {flagCount} need{flagCount === 1 ? "s" : ""} attention
						</span>
					) : (
						<span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
							<ShieldCheck className="h-3 w-3" /> All checks ok
						</span>
					)}
				</div>
				<div className="flex items-center gap-3">
					<button
						type="button"
						onClick={() => void load()}
						disabled={loading}
						className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink disabled:opacity-50"
					>
						<RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Re-check
					</button>
					<button
						type="button"
						onClick={() => void finishAndExit()}
						disabled={completing}
						className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink disabled:opacity-50"
					>
						<X className="h-3.5 w-3.5" /> Close
					</button>
				</div>
			</header>

			<main className="flex-1 overflow-y-auto px-6 py-6">
				<div className="mx-auto w-full max-w-3xl">
					<p className="text-xs text-ink-3">
						Advisory check. {okCount}/{items.length} checks pass. Nothing here writes state —
						approve or review each item before continuing.
					</p>

					<ul className="mt-4 flex flex-col gap-3">
						{items.map((item) => {
							const isAccepted = accepted[item.id] ?? false;
							const isReviewing = reviewing[item.id] ?? false;
							return (
								<li
									key={item.id}
									className={cn(
										"rounded border bg-paper p-4",
										isAccepted ? "border-emerald-300" : isReviewing ? "border-amber-300" : "border-line",
									)}
								>
									<div className="flex items-start justify-between gap-4">
										<div className="flex-1">
											<div className="flex items-center gap-2">
												<span className="text-sm font-semibold text-ink">{item.title}</span>
												<StatusBadge status={item.status} />
											</div>
											<p className="mt-1 text-xs text-ink-2">{item.detail}</p>
											{item.recommendation ? (
												<p className="mt-1.5 text-xs text-ink-3">
													<span className="font-medium text-ink-2">Suggested:</span>{" "}
													{item.recommendation}
												</p>
											) : null}
										</div>
										<div className="flex shrink-0 items-center gap-2">
											<button
												type="button"
												onClick={() => toggleAccept(item.id)}
												className={cn(
													"rounded border px-2.5 py-1 text-xs font-medium transition-colors",
													isAccepted
														? "border-emerald-300 bg-emerald-50 text-emerald-700"
														: "border-line text-ink-3 hover:border-ink-3 hover:text-ink",
												)}
											>
												Accept
											</button>
											<button
												type="button"
												onClick={() => toggleReview(item.id)}
												className={cn(
													"rounded border px-2.5 py-1 text-xs font-medium transition-colors",
													isReviewing
														? "border-amber-300 bg-amber-50 text-amber-700"
														: "border-line text-ink-3 hover:border-ink-3 hover:text-ink",
												)}
											>
												Review
											</button>
										</div>
									</div>
								</li>
							);
						})}
					</ul>

					<div className="mt-6 flex items-center justify-between rounded border border-line bg-paper p-3">
						<p className="text-xs text-ink-3">
							Check finished · {new Date(result.generatedAt).toLocaleString()}
						</p>
						<button
							type="button"
							onClick={() => void finishAndExit()}
							disabled={completing || items.some((i) => i.status !== "ok" && !accepted[i.id] && !reviewing[i.id])}
							className="rounded bg-ink px-4 py-2 text-xs font-medium text-paper disabled:opacity-40"
						>
							Continue
						</button>
					</div>
				</div>
			</main>
		</div>
	);
}
