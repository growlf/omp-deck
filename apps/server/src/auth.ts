import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Option A gate (issue #6) — a single shared credential, a signed, short-lived
 * httpOnly session cookie, and login rate-limiting. The cookie carries only
 * the expiry and an HMAC proof — never the password.
 */

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12h

/**
 * Derive a stable HMAC key from the configured credential. The cookie never
 * contains the credential; it proves possession of one derived from it.
 */
export function sessionSecret(password: string): string {
	return createHmac("sha256", "omp-deck-session-v1").update(password).digest("hex");
}

/** `token` = `<expiresAtUnixMs>.<hmacHex>` — no credential material. */
export function issueSessionToken(password: string, now: number = Date.now(), ttlMs: number = SESSION_TTL_MS): string {
	const expiresAt = now + ttlMs;
	const sig = createHmac("sha256", sessionSecret(password)).update(String(expiresAt)).digest("hex");
	return `${expiresAt}.${sig}`;
}

export function verifySessionToken(token: string, password: string, now: number = Date.now()): boolean {
	const dot = token.indexOf(".");
	if (dot < 1) return false;
	const expiresAt = Number(token.slice(0, dot));
	const sig = token.slice(dot + 1);
	if (!Number.isFinite(expiresAt) || expiresAt < now) return false;
	if (!/^[0-9a-f]{64}$/.test(sig)) return false;
	const expected = createHmac("sha256", sessionSecret(password)).update(String(expiresAt)).digest("hex");
	return timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

/**
 * Identity check for the configured credential. Timing-safe and constant-time
 * against any length (like internal-auth) — the whole credential is compared,
 * never anything prefixed.
 */
export function verifyPassword(candidate: string, configured: string): boolean {
	const a = Buffer.from(createHmac("sha256", "omp-deck-login").update(candidate).digest());
	const b = Buffer.from(createHmac("sha256", "omp-deck-login").update(configured).digest());
	return timingSafeEqual(a, b);
}

/** Sliding-window in-memory rate limiter — a shared counter (single-user app).
 * The clock is injectable so tests can assert window/lock semantics. */
export class LoginRateLimiter {
	private attempts: number[] = [];
	private lockedUntil = 0;

	constructor(
		private readonly maxFailures: number = 5,
		private readonly windowMs: number = 5 * 60 * 1000,
		private readonly lockMs: number = 5 * 60 * 1000,
		private readonly now: () => number = Date.now,
	) {}

	get locked(): boolean {
		return this.lockedUntil > this.now();
	}

	get remainingLockMs(): number {
		return Math.max(0, this.lockedUntil - this.now());
	}

	/** Records one failure. Call on every wrong password. */
	fail(): void {
		const now = this.now();
		this.attempts = this.attempts.filter((t) => now - t < this.windowMs);
		this.attempts.push(now);
		if (this.attempts.length >= this.maxFailures) {
			this.lockedUntil = now + this.lockMs;
			this.attempts = [];
		}
	}

	/** Allowed when not locked. Call before checking the password. */
	get allowed(): boolean {
		return !this.locked;
	}
}

export const SESSION_COOKIE = "omp-deck-session";

/** Cookie attributes. Secure only when TLS is in play (self-signed HTTPS reuse). */
export function sessionCookieHeader(token: string, expiresAtUnixMs: number, secure: boolean): string {
	const maxAge = Math.max(0, Math.floor((expiresAtUnixMs - Date.now()) / 1000));
	const attrs = [
		`${SESSION_COOKIE}=${token}`,
		"Path=/",
		"HttpOnly",
		"SameSite=Strict",
		`Max-Age=${maxAge}`,
	];
	if (secure) attrs.push("Secure");
	return attrs.join("; ");
}

/** Extract the session token from a Cookie header. Never logs the token.
 * Duplicate session cookies: the LAST valid value wins (most recent write). */
export function readSessionToken(cookieHeader: string | null): string | null {
	if (!cookieHeader) return null;
	let found: string | null = null;
	for (const part of cookieHeader.split(";")) {
		const eq = part.indexOf("=");
		if (eq < 0) continue;
		if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
		const v = part.slice(eq + 1).trim();
		if (v.length > 0) found = v;
	}
	return found;
}

export const AUTH_PAGE_TEMPLATE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>omp-deck — sign in</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0d12; color: #e6e9ef; font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: 92%; max-width: 420px; background: #14181f; border: 1px solid #232a36; border-radius: 14px; padding: 32px 28px; }
  h1 { font-size: 20px; margin: 0 0 6px; letter-spacing: 0.2px; }
  p.sub { margin: 0 0 20px; color: #98a1b3; font-size: 13px; }
  label { display: block; font-size: 13px; color: #b9c2d0; margin-bottom: 6px; }
  input[type=password] { width: 100%; background: #0e1218; color: #e6e9ef; border: 1px solid #2c3442; border-radius: 8px; padding: 10px 12px; font-size: 15px; }
  input[type=password]:focus { outline: 2px solid #4a6cff; outline-offset: 1px; }
  button { width: 100%; margin-top: 14px; background: #4a6cff; color: #fff; border: 0; border-radius: 8px; padding: 11px 12px; font-size: 15px; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .error { margin-top: 12px; color: #ff8f8f; font-size: 13px; min-height: 18px; }
  .hint { margin-top: 14px; color: #6d7787; font-size: 12px; }
</style>
</head>
<body>
<main>
  <h1>omp-deck</h1>
  <p class="sub">Sign in to reach your local deck.</p>
  <form method="post" action="/login" autocomplete="on">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required fill="none" autofocus>
    <button type="submit">Sign in</button>
    <div class="error" id="error" role="alert">{{ERROR}}</div>
  </form>
  <p class="hint">Single shared credential. Not per-user accounts.</p>
</main>
</body>
</html>`;
