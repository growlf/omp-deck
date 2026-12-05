/**
 * HTTP-edge gate logic (issue #6, Option A) — pure functions, no I/O, so the
 * placement/ordering/shape contract can be unit-tested without a live server.
 *
 * Public routes:
 *  - `/api/health` — minimal probe for the compose healthcheck. Deliberately
 *    minimal: ok/version/uptimeSecs only, no host paths, pids, or build
 *    identity, regardless of authentication.
 *  - `/login` — the sign-in page, public only when the gate is ON.
 *
 * Everything else requires a valid session cookie when the gate is on.
 */

/** True for loopback binds only — anything beyond this (e.g. a public/LAN
 * interface) is where the gate is required. 127.0.0.0/8 counts as loopback. */
export function isLoopbackHost(host: string): boolean {
	const h = host.trim().toLowerCase().replace(/\.$/, "");
	if (h === "localhost" || h === "::1" || h === "[::1]") return true;
	if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
	return false;
}

/** Which public route this pathname is, if any. "login" requires the gate
 * to be ON — with the gate off, /login is not a special case at all. */
export function isPublicPath(pathname: string, authEnabled: boolean): "login" | "health" | null {
	if (pathname === "/api/health") return "health";
	if (authEnabled && pathname === "/login") return "login";
	return null;
}

/** Minimal public health payload — nothing beyond what the healthcheck needs. */
export function minimalHealthPayload(info: { version: string }, uptimeSecs: number): {
	ok: true;
	version: string;
	uptimeSecs: number;
} {
	return { ok: true, version: info.version, uptimeSecs };
}

/**
 * Response for an unauthorized request, or null when the request is authorized.
 *  - /api/*       → 401 JSON (unauthenticated API caller gets an error, not a page)
 *  - /uploads/*   → 404 (no path leak)
 *  - /ws          → 401 (handshake never completes)
 *  - otherwise    → 303 → /login (no-store)
 */
export function gateBlockResponse(pathname: string, authorized: boolean): Response | null {
	if (authorized) return null;
	if (pathname.startsWith("/api/")) {
		return new Response(JSON.stringify({ error: "unauthorized" }), {
			status: 401,
			headers: { "content-type": "application/json", "cache-control": "no-store" },
		});
	}
	if (pathname.startsWith("/uploads/")) {
		return new Response("not found", { status: 404 });
	}
	if (pathname === "/ws") {
		return new Response("unauthorized", { status: 401 });
	}
	return new Response(null, {
		status: 303,
		headers: { location: "/login", "cache-control": "no-store" },
	});
}
