/**
 * Tests for the workspace-list pure helpers.
 */
import { describe, expect, test } from "bun:test";

import type { WorkspaceEntry } from "@omp-deck/protocol";

import {
	normalizePath,
	parseWorkspaces,
	addWorkspace,
	removeWorkspace,
	classifyWorkspaces,
} from "./workspace-list";

function entry(cwd: string, label = "", sessionCount = 1): WorkspaceEntry {
	return { cwd, label, sessionCount };
}

describe("normalizePath", () => {
	test("trims whitespace", () => {
		expect(normalizePath("  /tmp/a  ")).toBe("/tmp/a");
	});

	test("strips trailing slash", () => {
		expect(normalizePath("/tmp/a/")).toBe("/tmp/a");
	});

	test("converts backslashes to forward slashes", () => {
		expect(normalizePath("C:\\foo\\bar")).toBe("C:/foo/bar");
	});

	test("collapses repeated slashes", () => {
		expect(normalizePath("/tmp//a///b")).toBe("/tmp/a/b");
	});

	test("preserves root", () => {
		expect(normalizePath("/")).toBe("/");
	});

	test("preserves drive-letter root", () => {
		expect(normalizePath("C:/")).toBe("C:/");
	});

	test("empty string stays empty", () => {
		expect(normalizePath("")).toBe("");
		expect(normalizePath("   ")).toBe("");
	});
});

describe("parseWorkspaces", () => {
	test("deduplicates entries", () => {
		expect(parseWorkspaces("/a,/a,/b")).toEqual(["/a", "/b"]);
	});

	test("normalizes paths before deduplication", () => {
		expect(parseWorkspaces("/a/,/a,/b/")).toEqual(["/a", "/b"]);
	});

	test("empty string returns empty list", () => {
		expect(parseWorkspaces("")).toEqual([]);
	});

	test("undefined returns empty list", () => {
		expect(parseWorkspaces(undefined)).toEqual([]);
	});

	test("skips blank segments and non-comma junk is kept as paths", () => {
		expect(parseWorkspaces("/a,,/b")).toEqual(["/a", "/b"]);
	});
});

describe("addWorkspace", () => {
	test("appends a new path", () => {
		expect(addWorkspace("/a", "/b")).toBe("/a,/b");
	});

	test("dedupes against existing entries", () => {
		expect(addWorkspace("/a", "/a/")).toBe("/a");
	});

	test("normalizes the added path", () => {
		expect(addWorkspace("/a", "/b/")).toBe("/a,/b");
	});

	test("rejects paths containing a comma", () => {
		expect(() => addWorkspace("/a", "/b,/c")).toThrow("invalid workspace path");
	});

	test("rejects empty paths", () => {
		expect(() => addWorkspace("/a", "")).toThrow("invalid workspace path");
		expect(() => addWorkspace("/a", "   ")).toThrow("invalid workspace path");
	});
});

describe("removeWorkspace", () => {
	test("removes a present path", () => {
		expect(removeWorkspace("/a,/b", "/b")).toBe("/a");
	});

	test("removing a path that is not present is a no-op", () => {
		expect(removeWorkspace("/a,/b", "/c")).toBe("/a,/b");
	});

	test("matches the path after normalization", () => {
		expect(removeWorkspace("/a/", "/a")).toBe("");
	});
});

describe("classifyWorkspaces", () => {
	test("classifies default, pinned and recent", () => {
		const entries = [entry("/d", "def", 3), entry("/p1", "pin", 2), entry("/r1", "rec", 1)];
		const out = classifyWorkspaces(entries, "/d", "/p1");
		expect(out.default.map((e) => e.cwd)).toEqual(["/d"]);
		expect(out.pinned.map((e) => e.cwd)).toEqual(["/p1"]);
		expect(out.recent.map((e) => e.cwd)).toEqual(["/r1"]);
	});

	test("a path that is both default and pinned lands in default, not pinned", () => {
		const entries = [entry("/d", "def", 3)];
		const out = classifyWorkspaces(entries, "/d", "/d");
		expect(out.default.map((e) => e.cwd)).toEqual(["/d"]);
		expect(out.pinned).toEqual([]);
		expect(out.recent).toEqual([]);
	});

	test("pinned entries keep the order of the pinned list", () => {
		const entries = [entry("/p3", "c", 5), entry("/p1", "a", 2)];
		const out = classifyWorkspaces(entries, "/d", "/p1,/p2,/p3");
		expect(out.pinned.map((e) => e.cwd)).toEqual(["/p1", "/p2", "/p3"]);
	});

	test("pinned paths with no matching entry still appear with no session data", () => {
		const entries = [entry("/p1", "a", 2)];
		const out = classifyWorkspaces(entries, "/d", "/p1,/p2");
		expect(out.pinned).toHaveLength(2);
		expect(out.pinned[0]).toEqual({ cwd: "/p1", label: "a", sessionCount: 2 });
		expect(out.pinned[1]).toEqual({ cwd: "/p2", label: "", sessionCount: 0 });
	});

	test("pinned order skips the default when the default is pinned", () => {
		const entries = [entry("/d", "def", 1), entry("/p1", "a", 1), entry("/p2", "b", 1)];
		const out = classifyWorkspaces(entries, "/d", "/d,/p1,/p2");
		expect(out.default.map((e) => e.cwd)).toEqual(["/d"]);
		expect(out.pinned.map((e) => e.cwd)).toEqual(["/p1", "/p2"]);
	});

	test("normalizes paths before comparing", () => {
		const entries = [entry("/d/", "def", 1), entry("/p1/", "a", 1), entry("C:\\r1", "c", 1)];
		const out = classifyWorkspaces(entries, "/d", "/p1");
		expect(out.default.map((e) => e.cwd)).toEqual(["/d"]);
		expect(out.pinned.map((e) => e.cwd)).toEqual(["/p1"]);
		expect(out.recent.map((e) => e.cwd)).toEqual(["C:/r1"]);
	});

	test("deduplicates entries by normalized path", () => {
		const entries = [entry("/r1", "first", 1), entry("/r1/", "second", 9)];
		const out = classifyWorkspaces(entries, "/d", undefined);
		expect(out.recent).toHaveLength(1);
		expect(out.recent[0]).toEqual({ cwd: "/r1", label: "first", sessionCount: 1 });
	});

	test("recent entries keep their original order", () => {
		const entries = [entry("/r1"), entry("/r2"), entry("/r3")];
		const out = classifyWorkspaces(entries, "/d", undefined);
		expect(out.recent.map((e) => e.cwd)).toEqual(["/r1", "/r2", "/r3"]);
	});
});
