import { describe, test, expect } from "bun:test";
import { issueSessionToken } from "../auth.ts";
import {
	mintAgentToken,
	isAuthorizedFor,
	verifyAgentToken,
	mintInternalToken,
	verifyInternalToken,
	AGENT_AUTH_HEADER,
	AGENT_TOKEN_ENV,
	INTERNAL_AUTH_HEADERS,
} from "./internal-auth.ts";

describe("mintAgentToken", () => {
	test("is stable within a process (same token across calls)", () => {
		expect(mintAgentToken()).toBe(mintAgentToken());
	});

	test("has a stable shape (64 hex chars = 32 bytes)", () => {
		const token = mintAgentToken();
		expect(token).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("verifyAgentToken", () => {
	test("accepts the minted token", () => {
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: { [AGENT_AUTH_HEADER]: mintAgentToken() },
		});
		expect(verifyAgentToken(req).ok).toBe(true);
	});

	test("rejects a wrong token", () => {
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: { [AGENT_AUTH_HEADER]: "0".repeat(64) },
		});
		const result = verifyAgentToken(req);
		expect(result.ok).toBe(false);
	});

	test("rejects a missing header", () => {
		const req = new Request("http://127.0.0.1/api/tasks");
		const result = verifyAgentToken(req);
		expect(result.ok).toBe(false);
	});

	test("rejects a length-mismatched token without throwing", () => {
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: { [AGENT_AUTH_HEADER]: "deadbeef" },
		});
		expect(verifyAgentToken(req).ok).toBe(false);
	});
});

describe("mintInternalToken / verifyInternalToken", () => {
	test("roundtrip: a fresh run token verifies", () => {
		const runId = "run_test_1";
		const token = mintInternalToken(runId);
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: {
				[INTERNAL_AUTH_HEADERS.token]: token,
				[INTERNAL_AUTH_HEADERS.runId]: runId,
			},
		});
		const result = verifyInternalToken(req);
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.runId).toBe(runId);
	});

	test("rejects a token minted for a different runId", () => {
		const token = mintInternalToken("run_test_1");
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: {
				[INTERNAL_AUTH_HEADERS.token]: token,
				[INTERNAL_AUTH_HEADERS.runId]: "run_test_2",
			},
		});
		expect(verifyInternalToken(req).ok).toBe(false);
	});

	test("rejects a tampered token", () => {
		const runId = "run_test_3";
		const token = mintInternalToken(runId);
		const flipped = (token[0] === "0" ? "1" : "0") + token.slice(1);
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: {
				[INTERNAL_AUTH_HEADERS.token]: flipped,
				[INTERNAL_AUTH_HEADERS.runId]: runId,
			},
		});
		expect(verifyInternalToken(req).ok).toBe(false);
	});

	test("rejects missing headers", () => {
		const req = new Request("http://127.0.0.1/api/tasks");
		expect(verifyInternalToken(req).ok).toBe(false);
	});

	test("rejects a runId that is present but the token is for another run", () => {
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: {
				[INTERNAL_AUTH_HEADERS.token]: mintInternalToken("run_other"),
				[INTERNAL_AUTH_HEADERS.runId]: "run_test_4",
			},
		});
		expect(verifyInternalToken(req).ok).toBe(false);
	});
});

describe("AGENT_TOKEN_ENV", () => {
	test("export matches the documented env var name", () => {
		expect(AGENT_TOKEN_ENV).toBe("OMP_DECK_AGENT_TOKEN");
	});
});

describe("isAuthorizedFor", () => {
	function cookieReq(password: string, extra: Record<string, string> = {}): Request {
		// Mint a real session cookie with the real gate math (auth.ts), so the
		// test exercises the same verification path the server takes.
		const token = issueSessionToken(password);
		return new Request("http://127.0.0.1/", {
			headers: { cookie: `${"omp-deck-session"}=${token}`, ...extra },
		});
	}
	const password = "test-gate-password-not-a-real-secret-0123456789abcdef";

	test("gate off → authorized regardless of headers (current behavior)", () => {
		const req = new Request("http://127.0.0.1/api/tasks");
		expect(isAuthorizedFor(req, "/api/tasks", false, password)).toBe(true);
	});

	test("gate on, no credential → unauthorized on every path", () => {
		for (const pathname of ["/", "/ws", "/uploads/img.png", "/api/tasks"]) {
			const req = new Request(`http://127.0.0.1${pathname}`);
			expect(isAuthorizedFor(req, pathname, true, password)).toBe(false);
		}
	});

	test("gate on, valid session cookie → authorized on any path", () => {
		for (const pathname of ["/", "/ws", "/uploads/img.png", "/api/tasks"]) {
			const req = cookieReq(password);
			expect(isAuthorizedFor(req, pathname, true, password)).toBe(true);
		}
	});

	test("gate on, stale/wrong cookie → unauthorized", () => {
		const req = new Request("http://127.0.0.1/api/tasks", {
			headers: { cookie: "omp-deck-session=not-a-real-token" },
		});
		expect(isAuthorizedFor(req, "/api/tasks", true, password)).toBe(false);
	});

	test("agent token → authorized on /api/* only", () => {
		const agentReq = () =>
			new Request("http://127.0.0.1/api/tasks", { headers: { [AGENT_AUTH_HEADER]: mintAgentToken() } });

		expect(isAuthorizedFor(agentReq(), "/api/tasks", true, password)).toBe(true);

		// Non-/api paths reject the agent token.
		for (const pathname of ["/", "/ws", "/uploads/img.png", "/login"]) {
			const req = new Request(`http://127.0.0.1${pathname}`, {
				headers: { [AGENT_AUTH_HEADER]: mintAgentToken() },
			});
			expect(isAuthorizedFor(req, pathname, true, password)).toBe(false);
		}
	});

	test("internal runId-bound token → authorized on /api/* only", () => {
		const runId = "run_isAuthorizedFor";
		const internalReq = () =>
			new Request("http://127.0.0.1/api/tasks", {
				headers: {
					[INTERNAL_AUTH_HEADERS.token]: mintInternalToken(runId),
					[INTERNAL_AUTH_HEADERS.runId]: runId,
				},
			});

		expect(isAuthorizedFor(internalReq(), "/api/tasks", true, password)).toBe(true);

		const wsReq = new Request("http://127.0.0.1/ws", {
			headers: {
				[INTERNAL_AUTH_HEADERS.token]: mintInternalToken(runId),
				[INTERNAL_AUTH_HEADERS.runId]: runId,
			},
		});
		expect(isAuthorizedFor(wsReq, "/ws", true, password)).toBe(false);
	});

	test("cookie + agent token together → authorized (cookie wins)", () => {
		const req = cookieReq(password, { [AGENT_AUTH_HEADER]: mintAgentToken() });
		expect(isAuthorizedFor(req, "/api/tasks", true, password)).toBe(true);
		expect(isAuthorizedFor(req, "/ws", true, password)).toBe(true);
	});

	test("public paths are not this helper's concern (caller handles them first)", () => {
		// Defense in depth: the helper must NOT authorize /api/health or /login
		// on its own — the router's public handling happens before the gate.
		const req = new Request("http://127.0.0.1/login");
		expect(isAuthorizedFor(req, "/login", true, password)).toBe(false);
	});
});
