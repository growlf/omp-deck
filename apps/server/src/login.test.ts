import { describe, test, expect } from "bun:test";
import { handleLoginRequest, type LoginDeps } from "./login.ts";
import { LoginRateLimiter } from "./auth.ts";

function makeDeps(overrides: Partial<LoginDeps> = {}, events: string[] = []): { deps: LoginDeps; events: string[] } {
	const limiter = new LoginRateLimiter(5, 60_000, 60_000);
	const deps: LoginDeps = {
		expectedPassword: "correct horse battery staple",
		limiter,
		secureCookies: false,
		audit: (e) => events.push(e.action),
		...overrides,
	};
	return { deps, events };
}

function loginRequest(body?: Record<string, string>): Request {
	if (body === undefined) {
		return new Request("http://localhost/login", { method: "GET" });
	}
	return new Request("http://localhost/login", {
		method: "POST",
		body: new URLSearchParams(body),
	});
}

describe("handleLoginRequest", () => {
	test("GET returns the sign-in form with 200", async () => {
		const { deps } = makeDeps();
		const res = await handleLoginRequest(loginRequest(), deps);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/html");
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(await res.text()).toContain("Sign in");
	});

	test("POST wrong password → 401 form, login_failed audit, counted by limiter", async () => {
		const events: string[] = [];
		const { deps } = makeDeps({}, events);
		const res = await handleLoginRequest(loginRequest({ password: "wrong" }), deps);
		expect(res.status).toBe(401);
		expect(await res.text()).toContain("Incorrect password.");
		expect(events).toEqual(["login_failed"]);
		expect(deps.limiter.allowed).toBe(true); // not locked yet
	});

	test("POST correct password → 303 / + session cookie + login_success audit", async () => {
		const events: string[] = [];
		const { deps } = makeDeps({}, events);
		const res = await handleLoginRequest(loginRequest({ password: "correct horse battery staple" }), deps);
		expect(res.status).toBe(303);
		expect(res.headers.get("location")).toBe("/");
		expect(res.headers.get("cache-control")).toBe("no-store");
		const cookie = res.headers.get("set-cookie") ?? "";
		expect(cookie).toContain("omp-deck-session=");
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("SameSite=Strict");
		expect(cookie).toContain("Path=/");
		expect(cookie).toContain("Max-Age=");
		expect(cookie).not.toContain("Secure"); // no TLS in this test
		expect(cookie).not.toContain("Domain=");
		expect(events).toEqual(["login_success"]);
	});

	test("POST success with TLS → Secure cookie attribute", async () => {
		const { deps } = makeDeps({ secureCookies: true });
		const res = await handleLoginRequest(loginRequest({ password: "correct horse battery staple" }), deps);
		expect(res.headers.get("set-cookie")).toContain("Secure");
	});

	test("locked limiter → 401 form, login_locked audit, no success cookie", async () => {
		const events: string[] = [];
		const limiter = new LoginRateLimiter(1, 60_000, 60_000);
		limiter.fail(); // lock
		const { deps } = makeDeps({ limiter }, events);
		const res = await handleLoginRequest(loginRequest({ password: "correct horse battery staple" }), deps);
		expect(res.status).toBe(401);
		expect(await res.text()).toContain("Too many failed attempts");
		expect(events).toEqual(["login_locked"]); // login_failed never fires; limiter not re-failed
		expect(res.headers.get("set-cookie")).toBeNull();
	});

	test("POST malformed form body → 401 invalid form submission", async () => {
		const { deps } = makeDeps();
		const req = new Request("http://localhost/login", {
			method: "POST",
			headers: { "content-type": "text/plain" },
			body: "not-a-form",
		});
		const res = await handleLoginRequest(req, deps);
		expect(res.status).toBe(401);
		expect(await res.text()).toContain("Invalid form submission.");
	});
});
