import {
	AUTH_PAGE_TEMPLATE,
	SESSION_TTL_MS,
	issueSessionToken,
	sessionCookieHeader,
	verifyPassword,
	LoginRateLimiter,
} from "./auth.ts";

/**
 * The /login handler core, extracted from index.ts's closure so it can be
 * unit-tested without a live server. All decisions are driven by injected
 * dependencies — nothing here reads config or the environment.
 */
export interface LoginDeps {
	/** The shared password the server is configured with. Called only when the
	 * gate is on, so this is never undefined. */
	expectedPassword: string;
	/** The shared rate limiter — this instance is per-process. */
	limiter: LoginRateLimiter;
	/** TLS in play — Secure cookie attribute follows this. */
	secureCookies: boolean;
	/** Audit sink — called with login_locked/login_failed/login_success. */
	audit: (event: { action: string; path?: string; detail?: string }) => void;
}

function loginFormResponse(error?: string): Response {
	return new Response(AUTH_PAGE_TEMPLATE.replace("{{ERROR}}", error ?? ""), {
		status: error ? 401 : 200,
		headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
	});
}

export async function handleLoginRequest(req: Request, deps: LoginDeps): Promise<Response> {
	if (req.method !== "POST") return loginFormResponse();
	if (!deps.limiter.allowed) {
		deps.audit({ action: "login_locked", path: "/login" });
		return loginFormResponse("Too many failed attempts — try again later.");
	}
	let password = "";
	try {
		const form = await req.formData();
		const raw = form.get("password");
		if (typeof raw === "string") password = raw;
	} catch {
		return loginFormResponse("Invalid form submission.");
	}
	if (!verifyPassword(password, deps.expectedPassword)) {
		deps.limiter.fail();
		deps.audit({ action: "login_failed", path: "/login" });
		return loginFormResponse("Incorrect password.");
	}
	const now = Date.now();
	const expiresAt = now + SESSION_TTL_MS;
	const token = issueSessionToken(deps.expectedPassword, now);
	const cookie = sessionCookieHeader(token, expiresAt, deps.secureCookies);
	deps.audit({ action: "login_success", path: "/login" });
	return new Response(null, {
		status: 303,
		headers: { location: "/", "set-cookie": cookie, "cache-control": "no-store" },
	});
}
