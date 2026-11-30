/**
 * Feature — workspace-var validation in validateEnvValue.
 *
 * OMP_DECK_DEFAULT_CWD is a single path: commas are rejected.
 * OMP_DECK_WORKSPACES is comma-separated: empty segments are rejected.
 */
import { describe, expect, test } from "bun:test";

import { ENV_SCHEMA_BY_KEY, validateEnvValue } from "./env-schema.ts";

const cwdEntry = ENV_SCHEMA_BY_KEY.get("OMP_DECK_DEFAULT_CWD")!;
const workspacesEntry = ENV_SCHEMA_BY_KEY.get("OMP_DECK_WORKSPACES")!;

describe("validateEnvValue — workspace vars", () => {
	test("rejects a comma in the default cwd", () => {
		expect(validateEnvValue(cwdEntry, "/home/user/my,app")).toBe(
			"Path cannot contain a comma",
		);
	});

	test("accepts a plain default cwd and empty (unset)", () => {
		expect(validateEnvValue(cwdEntry, "/home/user/myapp")).toBeUndefined();
		expect(validateEnvValue(cwdEntry, "")).toBeUndefined();
	});

	test("accepts a well-formed OMP_DECK_WORKSPACES list", () => {
		expect(validateEnvValue(workspacesEntry, "/a,/b,/c")).toBeUndefined();
		expect(validateEnvValue(workspacesEntry, "")).toBeUndefined();
	});

	test("rejects empty segments in OMP_DECK_WORKSPACES", () => {
		expect(validateEnvValue(workspacesEntry, "/a,,/b")).toBe("Path must not be empty");
		expect(validateEnvValue(workspacesEntry, "/a,/b,")).toBe("Path must not be empty");
		expect(validateEnvValue(workspacesEntry, ",/a")).toBe("Path must not be empty");
	});
});
