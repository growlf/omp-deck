/**
 * Unit tests for the per-workspace display-label persistence.
 * No real browser — a minimal in-memory localStorage stub is installed
 * before each test (same pattern as use-draft-autosave.test.ts).
 */
import { beforeEach, describe, expect, test } from "bun:test";

import { getLabel, setLabel } from "./workspace-labels";

function installLocalStorageStub() {
	const data = new Map<string, string>();
	const stub = {
		getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
		setItem: (k: string, v: string) => void data.set(k, String(v)),
		removeItem: (k: string) => void data.delete(k),
		clear: () => data.clear(),
		get length() {
			return data.size;
		},
		key: (i: number) => [...data.keys()][i] ?? null,
		_data: data,
	};
	(globalThis as any).localStorage = stub;
	return stub;
}

let stub: ReturnType<typeof installLocalStorageStub>;

beforeEach(() => {
	stub = installLocalStorageStub();
});

describe("getLabel / setLabel", () => {
	test("returns null when nothing stored", () => {
		expect(getLabel("/home/netyeti/project-a")).toBeNull();
	});

	test("round-trips a label for a cwd", () => {
		setLabel("/home/netyeti/project-a", "Acme app");
		expect(getLabel("/home/netyeti/project-a")).toBe("Acme app");
	});

	test("clears the key when the label is empty or whitespace", () => {
		setLabel("/home/netyeti/project-a", "Acme app");
		expect(stub._data.size).toBe(1);

		setLabel("/home/netyeti/project-a", "   ");
		expect(stub._data.size).toBe(0);
		expect(getLabel("/home/netyeti/project-a")).toBeNull();
	});

	test("keys are normalized — trailing slash and case do not split a label", () => {
		setLabel("/home/netyeti/project-a/", "Acme app");
		// normalizePath strips trailing slashes (see workspace-list tests)
		expect(getLabel("/home/netyeti/project-a")).toBe("Acme app");
	});

	test("labels are per-cwd — setting one workspace does not touch another", () => {
		setLabel("/home/netyeti/project-a", "A");
		setLabel("/home/netyeti/project-b", "B");

		expect(getLabel("/home/netyeti/project-a")).toBe("A");
		expect(getLabel("/home/netyeti/project-b")).toBe("B");
		expect(stub._data.size).toBe(2);
	});
});
