/**
 * Event-trigger dispatch. The single place that decides which V1 routines
 * fire for an in-process event and fires them.
 *
 * Semantics (owner-accepted design, 2026-12-20):
 *   - A routine's event trigger matches when `source` equals the event's source.
 *   - If the trigger carries `type`, the event payload's `type` must equal it.
 *   - If the trigger carries `filter`, it is evaluated in the sandbox against
 *     the event payload (`trigger` global = the payload). Absent filter
 *     → always fire.
 *   - Fires are fire-and-forget: never awaited by the caller, never reject.
 *     Failures are logged, not thrown — event dispatch must not break the
 *     caller (e.g. a POST that just created a task).
 *   - One info-level, sound:false notification per matched dispatch, never
 *     per routine (quiet for bulk events; failure toasts from the runs
 *     themselves are kept).
 *   - Re-entrancy is bounded via a depth counter (default max 10) so a
 *     routine_finished chain can't recurse forever.
 */

import { parse as parseYaml } from "yaml";
import type { Routine } from "@omp-deck/protocol";
import { listRoutines } from "../db/routines.ts";
import { evaluate } from "./sandbox.ts";
import { notificationService } from "../notifications/index.ts";
import { logger } from "../log.ts";

const log = logger("routines:events");

export type EventSource = "deck_inbox" | "deck_task" | "routine_finished" | "telegram";

export interface EventPayload {
	source: EventSource;
	type: string;
	[key: string]: unknown;
}

export interface DispatchOptions {
	/** Recursion depth; caller increments when chaining routine_finished. */
	depth?: number;
}

const MAX_DEPTH = 10;

export async function dispatchEvent(
	payload: EventPayload,
	runner: {
		fire: (
			routineId: string,
			trigger: "event",
			payload: Record<string, unknown>,
			options?: DispatchOptions,
		) => Promise<void>;
	},
	options: DispatchOptions = {},
): Promise<void> {
	const depth = options.depth ?? 0;
	if (depth >= MAX_DEPTH) {
		log.info(`event ${payload.source}:${payload.type} dropped at depth ${depth}`);
		return;
	}
	const all = listRoutines();
	const matched: Routine[] = [];
	for (const routine of all) {
		if (routine.specVersion !== 1 || !routine.specYaml) continue;
		let triggers: unknown[];
		try {
			const spec = parseYaml(routine.specYaml) as { trigger?: unknown };
			triggers = Array.isArray(spec?.trigger) ? spec.trigger : [];
		} catch (err) {
			log.warn(`event match: failed to parse spec_yaml for routine "${routine.name}": ${String(err)}`);
			continue;
		}
		for (const t of triggers) {
			if (!t || typeof t !== "object") continue;
			if (!("event" in t)) continue;
			const raw = t.event;
			if (!raw || typeof raw !== "object") continue;
			if (!("source" in raw)) continue;
			const source = raw.source;
			if (typeof source !== "string") continue;
			const type = "type" in raw ? raw.type : undefined;
			if (type !== undefined && typeof type !== "string") continue;
			const filter = "filter" in raw ? raw.filter : undefined;
			if (filter !== undefined && typeof filter !== "string") continue;
			if (source !== payload.source) continue;
			if (type && type !== payload.type) continue;
			if (filter) {
				try {
					const truthy = await evaluate(filter, { trigger: payload });
					if (!truthy) continue;
				} catch (err) {
					log.warn(`event filter for routine "${routine.name}" threw: ${String(err)}`);
					continue;
				}
			}
			matched.push(routine);
			break; // one match per routine is enough
		}
	}
	if (matched.length === 0) return;
	for (const routine of matched) {
		void runner.fire(routine.id, "event", payload, { depth: depth + 1 })
			.catch((err) => {
				log.warn(`event fire failed for routine "${routine.name}": ${String(err)}`);
			});
	}
	void notificationService.notify({
		level: "info",
		title: `Routines fired by ${payload.source}:${payload.type}`,
		body: `fired ${matched.length} routine(s): ${matched.map((r) => r.name).join(", ")}`,
		sound: false,
		source: `deck:event:${payload.source}`,
	}).catch((err) => log.warn(`event notification failed: ${String(err)}`));
}
