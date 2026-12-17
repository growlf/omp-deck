import { describe, test, expect } from "bun:test";
import {
	mintAgentToken,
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
