/**
 * Plan-flow orchestrator — pure validation + transition + collation logic.
 *
 * No db, no SDK, no fs. The caller (routes-plan-flows.ts) persists + broadcasts;
 * this module answers: is this input valid, is this transition allowed, and
 * what does the collated result look like. It never performs I/O.
 *
 * State machine (owner-gated, no auto-approve):
 *   options → consensus (auto when 3 review submissions recorded)
 *   consensus → awaiting-approval (auto when 3 consensus submissions recorded)
 *   awaiting-approval → approved  (owner clicks Approve — requires majority)
 *   awaiting-approval → rejected  (owner clicks Reject)
 *   approved → executing (pair starts — 1 work + 1 watcher)
 *   executing → done (owner completes)
 *   options/consensus/awaiting-approval/approved/executing → rejected (owner)
 *   done, rejected → terminal
 *
 * Wave caps: review wave = exactly 3 submissions; consensus wave = 3;
 * pair = exactly 1 work + 1 watcher. Waves are enforced; every submission is
 * validated; wave transitions and collation are pure + replayable.
 */

import type { PlanFlowOption, PlanFlowStatus, PlanFlowSubmission } from "@omp-deck/protocol";

export const REVIEW_WAVE = 3;
export const CONSENSUS_WAVE = 3;

export const VALID_TRANSITIONS: Record<PlanFlowStatus, ReadonlyArray<PlanFlowStatus>> = {
	"options": ["consensus", "rejected"],
	"consensus": ["awaiting-approval", "rejected"],
	"awaiting-approval": ["approved", "rejected"],
	"approved": ["executing", "rejected"],
	"executing": ["done", "rejected"],
	"done": [],
	"rejected": [],
};

export const TERMINAL: ReadonlySet<PlanFlowStatus> = new Set(["done", "rejected"]);

/** Trimmed-normalized option title used for dedupe + matching. */
export function normalizeOptionTitle(title: string): string {
	return title.trim().replace(/\s+/g, " ").toLowerCase();
}

export function canTransition(from: PlanFlowStatus, to: PlanFlowStatus): boolean {
	return (VALID_TRANSITIONS[from] ?? []).includes(to);
}

// ─── Reviewer submission validation ────────────────────────────────────────

export interface PlanFlowReviewInput {
	lens: string;
	option: string;
	summary: string;
	confidence?: string;
	pros?: string[];
	cons?: string[];
	risks?: string[];
	tests?: string[];
}

function cleanStringList(input: unknown, field: string, maxItems: number, maxLen: number, errors: string[]): string[] | undefined {
	if (input === undefined || input === null) return undefined;
	if (!Array.isArray(input)) {
		errors.push(`${field} must be an array of strings`);
		return undefined;
	}
	if (input.length > maxItems) {
		errors.push(`${field}: max ${maxItems} items`);
		return undefined;
	}
	const out: string[] = [];
	for (const item of input) {
		if (typeof item !== "string" || item.trim().length === 0) {
			errors.push(`${field}: every item must be a non-empty string`);
			return undefined;
		}
		if (item.length > maxLen) {
			errors.push(`${field}: each item max ${maxLen} chars`);
			return undefined;
		}
		out.push(item.trim());
	}
	return out;
}

export function validateReviewInput(raw: unknown): { ok: true; value: PlanFlowReviewInput } | { ok: false; errors: string[] } {
	const errors: string[] = [];
	if (!raw || typeof raw !== "object") return { ok: false, errors: ["body must be an object"] };
	const r = raw as Record<string, unknown>;

	if (typeof r.lens !== "string" || r.lens.trim().length === 0) errors.push("lens is required");
	else if (r.lens.trim().length > 80) errors.push("lens: max 80 chars");

	if (typeof r.option !== "string" || r.option.trim().length === 0) errors.push("option is required");
	else if (r.option.trim().length > 160) errors.push("option: max 160 chars");

	if (typeof r.summary !== "string" || r.summary.trim().length === 0) errors.push("summary is required");
	else if (r.summary.trim().length > 2000) errors.push("summary: max 2000 chars");

	if (r.confidence !== undefined) {
		if (typeof r.confidence !== "string" || r.confidence.trim().length > 40) errors.push("confidence: max 40 chars");
	}

	const pros = cleanStringList(r.pros, "pros", 8, 200, errors);
	const cons = cleanStringList(r.cons, "cons", 8, 200, errors);
	const risks = cleanStringList(r.risks, "risks", 8, 200, errors);
	const tests = cleanStringList(r.tests, "tests", 8, 200, errors);

	if (errors.length > 0) return { ok: false, errors };
	return {
		ok: true,
		value: {
			lens: (r.lens as string).trim(),
			option: (r.option as string).trim(),
			summary: (r.summary as string).trim(),
			confidence: typeof r.confidence === "string" && r.confidence.trim() ? r.confidence.trim() : undefined,
			pros, cons, risks, tests,
		},
	};
}

// ─── Consensus submission validation ────────────────────────────────────────

export interface PlanFlowConsensusInput {
	lens: string;
	selectedOption: string;
	summary: string;
	confidence?: string;
}

export function validateConsensusInput(raw: unknown): { ok: true; value: PlanFlowConsensusInput } | { ok: false; errors: string[] } {
	const errors: string[] = [];
	if (!raw || typeof raw !== "object") return { ok: false, errors: ["body must be an object"] };
	const r = raw as Record<string, unknown>;

	if (typeof r.lens !== "string" || r.lens.trim().length === 0) errors.push("lens is required");
	else if (r.lens.trim().length > 80) errors.push("lens: max 80 chars");

	if (typeof r.selectedOption !== "string" || r.selectedOption.trim().length === 0) errors.push("selectedOption is required");
	else if (r.selectedOption.trim().length > 160) errors.push("selectedOption: max 160 chars");

	if (typeof r.summary !== "string" || r.summary.trim().length === 0) errors.push("summary is required");
	else if (r.summary.trim().length > 2000) errors.push("summary: max 2000 chars");

	if (r.confidence !== undefined) {
		if (typeof r.confidence !== "string" || r.confidence.trim().length > 40) errors.push("confidence: max 40 chars");
	}

	if (errors.length > 0) return { ok: false, errors };
	return {
		ok: true,
		value: {
			lens: (r.lens as string).trim(),
			selectedOption: (r.selectedOption as string).trim(),
			summary: (r.summary as string).trim(),
			confidence: typeof r.confidence === "string" && r.confidence.trim() ? r.confidence.trim() : undefined,
		},
	};
}

// ─── Submission gating ───────────────────────────────────────────────────────

export function canSubmitSubmission(flowStatus: PlanFlowStatus, existing: PlanFlowSubmission[], phase: "review" | "consensus"): { ok: true } | { ok: false; error: string } {
	const allowedStatus = phase === "review" ? "options" : "consensus";
	if (flowStatus !== allowedStatus) {
		return { ok: false, error: `flow is '${flowStatus}' — ${phase} submissions only accepted in '${allowedStatus}'` };
	}
	const mine = existing.filter((s) => s.phase === phase);
	if (mine.length >= (phase === "review" ? REVIEW_WAVE : CONSENSUS_WAVE)) {
		return { ok: false, error: `${phase} wave is complete (${mine.length}/${phase === "review" ? REVIEW_WAVE : CONSENSUS_WAVE})` };
	}
	return { ok: true };
}

export function duplicateLensError(existing: PlanFlowSubmission[], phase: "review" | "consensus", lens: string): string | null {
	const normalized = lens.trim().toLowerCase();
	for (const s of existing) {
		if (s.phase === phase && s.lens.trim().toLowerCase() === normalized) {
			return `lens '${lens}' already submitted for ${phase}`;
		}
	}
	return null;
}

// ─── Collation ───────────────────────────────────────────────────────────────

/** Collate reviewer submissions into unique options. Pure + replayable. */
export function collateOptions(submissions: Array<{ lens: string; option: string; summary: string }>): PlanFlowOption[] {
	const map = new Map<string, PlanFlowOption>();
	const order: string[] = [];
	for (const s of submissions) {
		const key = normalizeOptionTitle(s.option);
		let entry = map.get(key);
		if (!entry) {
			entry = { title: s.option.trim(), votes: 0, lenses: [], summary: s.summary.trim() };
			map.set(key, entry);
			order.push(key);
		}
		entry.votes += 1;
		if (!entry.lenses.some((l) => l.toLowerCase() === s.lens.trim().toLowerCase())) {
			entry.lenses.push(s.lens.trim());
		}
		if (!entry.summary && s.summary.trim()) entry.summary = s.summary.trim();
	}
	const options = order.map((k) => map.get(k)!);
	return options
		.slice()
		.sort((a, b) => (b.votes - a.votes) || (order.indexOf(normalizeOptionTitle(a.title)) - order.indexOf(normalizeOptionTitle(b.title))));
}

/**
 * Majority over collated options. A winner requires at least 2 of 3 votes
 * (STRICT majority of the wave — ties stay invalid).
 */
export function majorityConsensus(
	submissions: Array<{ selectedOption: string; lens: string }>,
	options: PlanFlowOption[],
): { winner: PlanFlowOption | null; counts: Record<string, number>; valid: boolean; total: number } {
	const byKey = new Map(options.map((o) => [normalizeOptionTitle(o.title), o]));
	const counts: Record<string, number> = {};
	for (const s of submissions) {
		const key = normalizeOptionTitle(s.selectedOption);
		const opt = byKey.get(key);
		if (!opt) continue; // caller validates existence before this runs
		counts[opt.title] = (counts[opt.title] ?? 0) + 1;
	}
	const total = submissions.length;
	const threshold = Math.floor(total / 2) + 1; // strict majority of submitted
	const maxVotes = Math.max(0, ...options.map((o) => counts[o.title] ?? 0));
	const leaders = options.filter((o) => (counts[o.title] ?? 0) === maxVotes && maxVotes > 0);
	const valid = total >= CONSENSUS_WAVE && maxVotes >= threshold && leaders.length === 1;
	const winner = valid ? leaders[0]! : null;
	return { winner, counts, valid, total };
}
