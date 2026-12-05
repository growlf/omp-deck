import { describe, test, expect } from "bun:test";
import {
	issueSessionToken,
	verifySessionToken,
	verifyPassword,
	LoginRateLimiter,
	SESSION_COOKIE,
	SESSION_TTL_MS,
	readSessionToken,
	sessionCookieHeader,
	sessionSecret,
} from "./auth.ts";

const PW = "correct horse battery staple";

describe("sessions", () => {
	test("issue + verify roundtrip", () => {
		const now = Date.now();
		const token = issueSessionToken(PW, now);
		expect(verifySessionToken(token, PW, now)).toBe(true);
	});

	test("verify fails for expired token", () => {
		const now = Date.now();
		const token = issueSessionToken(PW, now, 1000); // 1s TTL
		expect(verifySessionToken(token, PW, now + 5000)).toBe(false);
	});

	test("verify fails for tampered signature", () => {
		const now = Date.now();
		const token = issueSessionToken(PW, now);
		const [exp, sig] = token.split(".");
		expect(sig).toBeTruthy();
		const flipped = (sig ?? "0")[0] === "0" ? "1" : "0";
		const tampered = `${exp}.${flipped}${(sig ?? "0").slice(1)}`;
		expect(verifySessionToken(tampered, PW, now)).toBe(false);
	});

	test("token boundary: expiresAt == now is accepted (not yet expired)", () => {
		const now = Date.now();
		const token = issueSessionToken(PW, now, 0);
		expect(verifySessionToken(token, PW, now)).toBe(true);
		expect(verifySessionToken(token, PW, now + 1)).toBe(false);
	});

	test("verify fails for a token whose expiry segment is tampered", () => {
		const now = Date.now();
		const token = issueSessionToken(PW, now);
		const sig = token.split(".")[1] ?? "";
		const tampered = `${now + 60_000}.${sig}`; // future expiry, ORIGINAL signature
		expect(verifySessionToken(tampered, PW, now)).toBe(false);
	});

	test("verify fails for malformed token", () => {
		expect(verifySessionToken("garbage", PW)).toBe(false);
		expect(verifySessionToken("", PW)).toBe(false);
		expect(verifySessionToken("abc.def.ghi", PW)).toBe(false);
	});

	test("token never contains the password", () => {
		const token = issueSessionToken(PW);
		expect(token).not.toContain(PW);
		expect(token).toMatch(/^\d+\.[0-9a-f]{64}$/);
	});

	test("sessionSecret is stable and distinct from the password", () => {
		expect(sessionSecret(PW)).toBe(sessionSecret(PW));
		expect(sessionSecret(PW)).not.toBe(PW);
	});
});

describe("passwords", () => {
	test("verifyPassword matches and rejects", () => {
		expect(verifyPassword(PW, PW)).toBe(true);
		expect(verifyPassword("wrong", PW)).toBe(false);
		expect(verifyPassword("", PW)).toBe(false);
		expect(verifyPassword(PW, "wrong")).toBe(false);
	});
});

describe("login rate limiter", () => {
	test("failures older than the window are forgotten", () => {
		let t = 1_000_000;
		const limiter = new LoginRateLimiter(3, 1000, 1000, () => t);
		limiter.fail(); // t=1_000_000
		t += 600;
		limiter.fail(); // t=1_000_600 — within window
		t += 1400; // t=1_002_000 — first failure forgotten (1200ms old > 1000ms window)
		limiter.fail(); // within window → attempts=[600] → count 2 < 3
		expect(limiter.allowed).toBe(true);
	});

	test("lock expires after lockMs and the limiter reopens", () => {
		let t = 1_000_000;
		const limiter = new LoginRateLimiter(3, 60_000, 1000, () => t);
		limiter.fail();
		limiter.fail();
		limiter.fail(); // locked at t=1_000_000 (lock until now+1000)
		expect(limiter.allowed).toBe(false);
		t += 500;
		expect(limiter.allowed).toBe(false); // still locked
		t += 600; // t=1_001_100 > now+1000 → reopened
		expect(limiter.allowed).toBe(true);
	});

	test("allowed initially, then locked after max failures", () => {
		const limiter = new LoginRateLimiter(3, 60_000, 60_000);
		expect(limiter.allowed).toBe(true);
		limiter.fail();
		limiter.fail();
		expect(limiter.allowed).toBe(true); // not yet locked
		limiter.fail();
		expect(limiter.allowed).toBe(false);
		expect(limiter.locked).toBe(true);
		expect(limiter.remainingLockMs).toBeGreaterThan(0);
	});
});

describe("session cookie", () => {
	test("cookie header attributes", () => {
		const token = "123.abc";
		const expiresAt = Date.now() + 60_000;
		const header = sessionCookieHeader(token, expiresAt, false);
		expect(header).toContain(`${SESSION_COOKIE}=${token}`);
		expect(header).toContain("Path=/");
		expect(header).toContain("HttpOnly");
		expect(header).toContain("SameSite=Strict");
		expect(header).toContain("Max-Age=");
		expect(header).not.toContain("Secure");
		const secure = sessionCookieHeader(token, expiresAt, true);
		expect(secure).toContain("Secure");
		expect(secure).not.toContain("Domain=");
	});

	test("duplicate session cookies: LAST value wins", () => {
		expect(readSessionToken(`omp-deck-session=first; omp-deck-session=second`)).toBe("second");
	});

	test("readSessionToken parses cookie", () => {
		expect(readSessionToken(`other=1; ${SESSION_COOKIE}=tok123; theme=dark`)).toBe("tok123");
		expect(readSessionToken(null)).toBe(null);
		expect(readSessionToken("other=1")).toBe(null);
		expect(readSessionToken(`${SESSION_COOKIE}=`)).toBe(null);
	});
});

describe("TTL", () => {
	test("SESSION_TTL_MS is 12h", () => {
		expect(SESSION_TTL_MS).toBe(12 * 60 * 60 * 1000);
	});
});
