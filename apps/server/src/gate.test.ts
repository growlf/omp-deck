import { describe, test, expect } from "bun:test";
import {
	isLoopbackHost,
	isPublicPath,
	minimalHealthPayload,
	gateBlockResponse,
} from "./gate.ts";

describe("isLoopbackHost", () => {
	test("loopback-only binds", () => {
		expect(isLoopbackHost("127.0.0.1")).toBe(true);
		expect(isLoopbackHost("127.0.0.2")).toBe(true); // 127.0.0.0/8
		expect(isLoopbackHost("127.255.255.255")).toBe(true);
		expect(isLoopbackHost("localhost")).toBe(true);
		expect(isLoopbackHost("LOCALHOST")).toBe(true);
		expect(isLoopbackHost("localhost.")).toBe(true); // trailing dot
		expect(isLoopbackHost("::1")).toBe(true);
		expect(isLoopbackHost("[::1]")).toBe(true);
	});
	test("non-loopback binds", () => {
		expect(isLoopbackHost("0.0.0.0")).toBe(false);
		expect(isLoopbackHost("10.0.0.5")).toBe(false);
		expect(isLoopbackHost("192.168.1.10")).toBe(false);
		expect(isLoopbackHost("localhost2")).toBe(false);
		expect(isLoopbackHost("evil.example.com")).toBe(false);
		expect(isLoopbackHost("127.0.0.0x1")).toBe(false); // not a real address
	});
});

describe("isPublicPath", () => {
	test("/api/health is public with or without the gate", () => {
		expect(isPublicPath("/api/health", false)).toBe("health");
		expect(isPublicPath("/api/health", true)).toBe("health");
	});
	test("/login is public only when the gate is on", () => {
		expect(isPublicPath("/login", true)).toBe("login");
		expect(isPublicPath("/login", false)).toBeNull();
	});
	test("exact path matching — no /login prefix leakage", () => {
		expect(isPublicPath("/login2", true)).toBeNull();
		expect(isPublicPath("/login/", true)).toBeNull();
		expect(isPublicPath("/api/health/", true)).toBeNull();
		expect(isPublicPath("/api/health/extra", true)).toBeNull();
		expect(isPublicPath("/api/sessions", true)).toBeNull();
		expect(isPublicPath("/", false)).toBeNull();
	});
});

describe("minimalHealthPayload", () => {
	test("returns exactly ok/version/uptimeSecs — no paths, pids or build identity", () => {
		const payload = minimalHealthPayload({ version: "1.2.3" }, 42);
		expect(payload).toEqual({ ok: true, version: "1.2.3", uptimeSecs: 42 });
		expect(Object.keys(payload).sort()).toEqual(["ok", "uptimeSecs", "version"]);
	});
});

describe("gateBlockResponse", () => {
	test("returns null when authorized", () => {
		expect(gateBlockResponse("/api/sessions", true)).toBeNull();
		expect(gateBlockResponse("/", true)).toBeNull();
	});
	test("/api/* → 401 JSON", async () => {
		const res = gateBlockResponse("/api/sessions", false);
		expect(res).not.toBeNull();
		expect(res?.status).toBe(401);
		expect(res?.headers.get("content-type")).toBe("application/json");
		expect(res?.headers.get("cache-control")).toBe("no-store");
		expect(await res?.json()).toEqual({ error: "unauthorized" });
	});
	test("/uploads/* → 404 (no path leak)", () => {
		const res = gateBlockResponse("/uploads/foo.png", false);
		expect(res?.status).toBe(404);
	});
	test("/ws → 401 (handshake never completes)", () => {
		const res = gateBlockResponse("/ws", false);
		expect(res?.status).toBe(401);
	});
	test("else → 303 /login with no-store (never a 302 re-POST)", () => {
		const res = gateBlockResponse("/", false);
		expect(res?.status).toBe(303);
		expect(res?.headers.get("location")).toBe("/login");
		expect(res?.headers.get("cache-control")).toBe("no-store");
	});
});
