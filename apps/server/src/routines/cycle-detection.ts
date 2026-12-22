/**
 * Static event-trigger cycle detection (save-time).
 *
 * Every V1 run finishes with a `routine_finished:finished` event dispatch (see
 * routines-runner.ts's onFinalize). A routine whose event trigger could match
 * that event is a downstream node in a cycle graph: the run would loop back to
 * a routine that (transitively) re-arms the saved routine.
 *
 * The save-time check is conservative: a trigger whose type is unset or
 * "finished" and whose source is "routine_finished" is treated as matchable —
 * filters are sandbox expressions that can't be statically evaluated, so any
 * filter counts as matchable. Over-rejection is acceptable at save time; the
 * runtime depth guard (MAX_DEPTH in events.ts) stays in place as the backstop
 * and remains the only true bound on live runs.
 *
 * V0 routines (legacy single-action) are not part of the graph — they don't
 * emit `routine_finished`.
 */
import { parse as parseYaml } from "yaml";
import { listRoutines } from "../db/routines.ts";

interface RoutineNode {
	id: string;
	name: string;
	specYaml?: string;
}

const EVENT_SOURCE_MATCH = "routine_finished";
const EVENT_TYPE_FINISHED = "finished";

/**
 * Would this node be (re)fired by a `routine_finished:finished` event?
 *
 * Matches the same rules as the runtime dispatcher in events.ts — source
 * equality, optional type equality — with one simplification: any filter is
 * treated as matchable (static evaluation is impossible). An unparseable or
 * invalid spec cannot be statically ruled out either way, so it counts as
 * matchable (fail safe at save time; events.ts skips it at fire time).
 */
function matchesFinished(node: RoutineNode): boolean {
	if (!node.specYaml) return false;
	let spec: unknown;
	try {
		spec = parseYaml(node.specYaml);
	} catch {
		return true; // unparseable → assume matchable
	}
	if (!spec || typeof spec !== "object" || !("trigger" in spec)) return false;
	const triggers = (spec as { trigger: unknown }).trigger;
	if (!Array.isArray(triggers)) return false;
	for (const t of triggers) {
		if (!t || typeof t !== "object" || !("event" in t)) continue;
		const raw = (t as { event: unknown }).event;
		if (!raw || typeof raw !== "object" || !("source" in raw)) continue;
		if ((raw as { source: unknown }).source !== EVENT_SOURCE_MATCH) continue;
		const type = (raw as { type?: unknown }).type;
		if (type !== undefined && type !== EVENT_TYPE_FINISHED) continue;
		return true;
	}
	return false;
}

/**
 * Find a cycle through the saved routine in the routine_finished graph, or
 * null if none exists.
 *
 * Edge X → Y means "X's finish emits routine_finished:finished, and Y's event
 * trigger could match it". The saved routine is the graph root; every other
 * node follows the same rule (every V1 routine emits routine_finished at
 * finish). Returns the loop path — routine names, e.g. ["a","b","a"] — or
 * null. V0 routines and routines without a parseable spec are not part of the
 * graph.
 */
export function findCycleFor(saved: { id: string; name?: string; specYaml?: string }): string[] | null {
	const nodes = new Map<string, RoutineNode>();
	for (const r of listRoutines()) {
		if (r.specVersion !== 1) continue; // V0 — never emits routine_finished
		if (r.id === saved.id) continue; // replaced by the pending entry
		nodes.set(r.id, { id: r.id, name: r.name, specYaml: r.specYaml });
	}
	nodes.set(saved.id, { id: saved.id, name: saved.name ?? "<new>", specYaml: saved.specYaml });

	const edges = new Map<string, string[]>();
	const matchable = new Set([...nodes.values()].filter(matchesFinished).map((n) => n.id));
	for (const id of nodes.keys()) {
		edges.set(id, [...matchable]);
	}

	// DFS — find any loop containing the saved routine. `results` are returned
	// to the caller; a plain recursive descent over a small graph is simpler
	// than a SCC library.
	const onStack = new Set<string>();
	const path: string[] = [];
	const dfs = (id: string): string[] | null => {
		if (onStack.has(id)) {
			if (id === saved.id) return [...path.slice(path.indexOf(id)), id];
			return null;
		}
		onStack.add(id);
		path.push(id);
		for (const next of edges.get(id) ?? []) {
			const loop = dfs(next);
			if (loop) return loop;
		}
		path.pop();
		onStack.delete(id);
		return null;
	};
	const found = dfs(saved.id);
	if (!found) return null;
	// Map the loop back to routine names; the pending routine's own name is used.
	return found.map((id) => nodes.get(id)?.name ?? id);
}
