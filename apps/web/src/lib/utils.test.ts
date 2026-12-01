/**
 * Tests for the browser-side path join helper.
 */
import { describe, expect, test } from "bun:test";

import { joinPosixPath } from "./utils";

describe("joinPosixPath", () => {
	test("joins simple segments", () => {
		expect(joinPosixPath("/home/user", "proj")).toBe("/home/user/proj");
	});

	test("skips empty and '.' segments", () => {
		expect(joinPosixPath("/home/user/", "proj")).toBe("/home/user/proj");
		expect(joinPosixPath("/a/./b/", "d")).toBe("/a/b/d");
		expect(joinPosixPath("/", "")).toBe("/");
	});

	test("collapses duplicate slashes", () => {
		expect(joinPosixPath("/a//b///c", "d")).toBe("/a/b/c/d");
	});

	test("treats '..' as segment-pop", () => {
		expect(joinPosixPath("/a/b/c", "..")).toBe("/a/b");
		expect(joinPosixPath("/a/b/c", "../d")).toBe("/a/b/d");
		expect(joinPosixPath("/a/b/c", "../..")).toBe("/a");
	});

	test("'..' at the root is a no-op", () => {
		expect(joinPosixPath("/", "..")).toBe("/");
		expect(joinPosixPath("/", "../..")).toBe("/");
	});

	test("absolute when any part is absolute, else relative", () => {
		expect(joinPosixPath("foo", "/bar")).toBe("/foo/bar");
		expect(joinPosixPath("foo", "bar")).toBe("foo/bar");
	});

	test("ignores undefined and null parts", () => {
		expect(joinPosixPath(undefined, "/a", null, "b")).toBe("/a/b");
		expect(joinPosixPath(null, null)).toBe("");
	});

	test("backslash is not a POSIX separator (caller pre-normalizes)", () => {
		expect(joinPosixPath("/a\\b", "c")).toBe("/a\\b/c");
	});

	test("trailing-slash base plus a normal folder name (the modal case)", () => {
		expect(joinPosixPath("/home/user/", "new-folder")).toBe("/home/user/new-folder");
		expect(joinPosixPath("/home/user", "new-folder")).toBe("/home/user/new-folder");
	});
});
