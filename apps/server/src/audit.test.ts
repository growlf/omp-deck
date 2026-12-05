import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { appendAudit, trimAuditLog } from "./audit.ts";

let dir: string;

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-test-"));
});

afterEach(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

describe("appendAudit", () => {
	test("writes JSONL line with 0o600 mode", () => {
		appendAudit({ action: "login_success", path: "/login", detail: "session:abc" }, dir);
		const file = path.join(dir, "session-audit.log");
		expect(fs.existsSync(file)).toBe(true);
		if (process.platform !== "win32") {
			const mode = fs.statSync(file).mode & 0o777;
			expect(mode).toBe(0o600);
		}
		const lines = fs.readFileSync(file, "utf8").trim().split("\n");
		expect(lines).toHaveLength(1);
		const line = JSON.parse(lines[0] ?? "{}");
		expect(line.action).toBe("login_success");
		expect(line.path).toBe("/login");
		expect(line.detail).toBe("session:abc");
		expect(line.ts).toBeTruthy();
	});

	test("appends without clobbering", () => {
		appendAudit({ action: "a", path: "/x" }, dir);
		appendAudit({ action: "b", path: "/y" }, dir);
		const lines = fs.readFileSync(path.join(dir, "session-audit.log"), "utf8").trim().split("\n");
		expect(lines).toHaveLength(2);
	});

	test("tightens mode on pre-existing file", () => {
		const file = path.join(dir, "session-audit.log");
		fs.writeFileSync(file, "", { mode: 0o644 });
		appendAudit({ action: "a", path: "/x" }, dir);
		if (process.platform !== "win32") {
			expect(fs.statSync(file).mode & 0o777).toBe(0o600);
		}
	});
});

describe("trimAuditLog", () => {
	test("no-op under cap", () => {
		appendAudit({ action: "a", path: "/x" }, dir);
		trimAuditLog(dir);
		const lines = fs.readFileSync(path.join(dir, "session-audit.log"), "utf8").trim().split("\n");
		expect(lines).toHaveLength(1);
	});

	test("trims to newest lines under the cap", () => {
		const file = path.join(dir, "session-audit.log");
		const lines = Array.from({ length: 20 }, (_, i) => `{"action":"a${i}","ts":"2026-01-01T00:00:00Z","path":"/","detail":""}`);
		fs.writeFileSync(file, lines.join("\n") + "\n");
		trimAuditLog(dir, 250);
		const kept = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
		expect(kept.length).toBeGreaterThan(0);
		expect(kept.length).toBeLessThan(20);
		// keeps the newest lines
		expect(kept[kept.length - 1]).toContain("a19");
	});
});
