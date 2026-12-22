/**
 * Internal bearer-token mint + verify for the deck's own in-process callers.
 *
 * Two callers need to reach the deck's own REST API without a user session:
 *  - the agent itself (the process whose bash/hooks run under the deck) —
 *    bound to a stable identity; and
 *  - the routine runner's http step (e.g. calls to /api/tasks) — bound to a
 *    specific runId so a leak of run A's token cannot authenticate as run B.
 *
 * The edge gate rejects every path other than /api/health and /login unless
 * it carries a signed session cookie. To let those in-process callers hit
 * the REST API, the deck mints an HMAC-SHA256 token per identity, hands it
 * to each caller (in-process env var for the agent; Authorization header
 * on outgoing localhost requests for the runner), and validates it on the
 * receiving side in the gate. The secret is a stable server-side env var
 * (boot-scoped random when unset); tokens are never persisted and never
 * logged.
 *
 * Threat model: this isn't user-facing auth. It is an internal bypass so
 * in-process callers can hit the deck's own REST API without round-tripping
 * a session cookie. /ws and /uploads stay session-cookie-only.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readSessionToken, verifySessionToken } from "../auth.ts";

const ENV_KEY = "DECK_INTERNAL_RUNNER_SECRET";
const HEADER_TOKEN = "X-Routine-Internal-Auth";
const HEADER_RUN_ID = "X-Routine-Run-Id";

/** Agent token: stable identity for the in-process agent, minted per boot. */
const AGENT_IDENTITY = "agent";
export const AGENT_AUTH_HEADER = "X-Agent-Internal-Auth";
export const AGENT_TOKEN_ENV = "OMP_DECK_AGENT_TOKEN";

let cachedSecret: string | null = null;

function getSecret(): string {
	if (cachedSecret) return cachedSecret;
	const existing = process.env[ENV_KEY];
	if (existing && existing.length >= 32) {
		cachedSecret = existing;
		return existing;
	}
	// First-boot: mint and stash in-process. Persisting it across restarts is
	// nice-to-have (avoids invalidating in-flight runs across a bounce) but
	// not required — in-flight runs die on restart anyway.
	const fresh = randomBytes(32).toString("hex");
	process.env[ENV_KEY] = fresh;
	cachedSecret = fresh;
	return fresh;
}

/** Compute the token bound to a specific runId. */
export function mintInternalToken(runId: string): string {
	return createHmac("sha256", getSecret()).update(runId).digest("hex");
}

/** Check whether the request headers contain a valid internal token for the claimed runId. */
export function verifyInternalToken(req: Request): { ok: true; runId: string } | { ok: false; reason: string } {
	const runId = req.headers.get(HEADER_RUN_ID);
	const presented = req.headers.get(HEADER_TOKEN);
	if (!runId || !presented) return { ok: false, reason: "missing headers" };
	const expected = mintInternalToken(runId);
	const a = Buffer.from(presented, "hex");
	const b = Buffer.from(expected, "hex");
	if (a.length !== b.length) return { ok: false, reason: "length mismatch" };
	if (!timingSafeEqual(a, b)) return { ok: false, reason: "hmac mismatch" };
	return { ok: true, runId };
}

/**
 * Edge-gate authorization decision — pure, no I/O, so the placement/ordering
 * contract can be unit-tested without a live server. Public paths are
 * handled by the caller before the gate runs, so this only ever sees
 * non-public paths.
 *
 * Priority:
 *  1. Gate off → authorized (current behavior).
 *  2. A valid session cookie → authorized (any path the gate sees).
 *  3. /api/* only → a valid agent token OR a valid internal runId-bound token.
 * Everything else → unauthorized.
 */
export function isAuthorizedFor(
	req: Request,
	pathname: string,
	authEnabled: boolean,
	authPassword: string | undefined,
): boolean {
	if (!authEnabled) return true;
	const cookieToken = readSessionToken(req.headers.get("cookie"));
	if (cookieToken && verifySessionToken(cookieToken, authPassword as string)) return true;
	if (pathname.startsWith("/api/")) {
		if (verifyAgentToken(req).ok) return true;
		if (verifyInternalToken(req).ok) return true;
	}
	return false;
}

/** The agent token: HMAC(secret, "agent") — stable for the life of the process. */
export function mintAgentToken(): string {
	return createHmac("sha256", getSecret()).update(AGENT_IDENTITY).digest("hex");
}

/** Check whether the request headers carry a valid agent token. */
export function verifyAgentToken(req: Request): { ok: true } | { ok: false; reason: string } {
	const presented = req.headers.get(AGENT_AUTH_HEADER);
	if (!presented) return { ok: false, reason: "missing agent token" };
	const expected = mintAgentToken();
	const a = Buffer.from(presented, "hex");
	const b = Buffer.from(expected, "hex");
	if (a.length !== b.length) return { ok: false, reason: "length mismatch" };
	if (!timingSafeEqual(a, b)) return { ok: false, reason: "hmac mismatch" };
	return { ok: true };
}

export const INTERNAL_AUTH_HEADERS = {
	token: HEADER_TOKEN,
	runId: HEADER_RUN_ID,
};
