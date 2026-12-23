import { expect, test } from "bun:test";

import { serverErrorMessage } from "./ConfirmRemoveModal";

// The remove flow swallowed server failures and left only a Cancel button
// visible. The modal now surfaces the server body inline via this helper —
// pin the parse contract so the modal is never silently wrong again.

test("extracts the server error string from a wrapped HTTP throw", () => {
	const e = new Error('HTTP 400 /api/settings/env: {"error":"Workspace path is not allowed"}');
	expect(serverErrorMessage(e)).toBe("Workspace path is not allowed");
});

test("falls back to the raw message when the body is unparseable", () => {
	const e = new Error("HTTP 500 /api/settings/env: not-json");
	expect(serverErrorMessage(e)).toBe("HTTP 500 /api/settings/env: not-json");
});

test("falls back to the raw message when the JSON body carries braces but is invalid", () => {
	const e = new Error('HTTP 500 /api/settings/env: {"error":"broken');
	expect(serverErrorMessage(e)).toBe('HTTP 500 /api/settings/env: {"error":"broken');
});

test("handles non-Error throws", () => {
	expect(serverErrorMessage("plain failure")).toBe("plain failure");
});

test("returns the raw message when the parsed body carries no usable error string", () => {
	const e = new Error('HTTP 400 /api/settings/env: {"error":""}');
	expect(serverErrorMessage(e)).toBe('HTTP 400 /api/settings/env: {"error":""}');
});
