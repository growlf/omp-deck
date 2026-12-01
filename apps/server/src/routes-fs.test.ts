/**
 * Feature — POST /fs/mkdir (non-recursive).
 *
 * Contract order: absolute path → no `..` segments → realpath of the parent
 * exists → resolved parent passes isCwdAllowed → target absent → single-level
 * mkdir without recursive → 200 with `{ path }`.
 *
 * `isCwdAllowed` re-checks HOME at call time, so tests pin HOME to a temp dir.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as fse from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { buildFsRouter } from "./routes-fs.ts";

const app = buildFsRouter();

let tmpRoot: string;
let originalHome: string | undefined;

beforeEach(async () => {
	originalHome = process.env.HOME;
	tmpRoot = await fse.mkdtemp(path.join(os.tmpdir(), "omp-deck-mkdir-test-"));
	process.env.HOME = tmpRoot;
});

afterEach(async () => {
	if (originalHome === undefined) delete process.env.HOME;
	else process.env.HOME = originalHome;
	await fse.rm(tmpRoot, { recursive: true, force: true });
});

async function post(body: unknown, url = "/fs/mkdir"): Promise<Response> {
	return app.request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

describe("POST /fs/mkdir", () => {
	test("creates the directory and returns its absolute path", async () => {
		const target = path.join(tmpRoot, "new-folder");
		const res = await post({ path: target });
		expect(res.status).toBe(200);
		const json = (await res.json()) as { path?: string };
		expect(json.path).toBe(path.resolve(target));
		expect(fs.statSync(target).isDirectory()).toBe(true);
	});

	test("rejects a relative path with 400", async () => {
		const res = await post({ path: "relative/path" });
		expect(res.status).toBe(400);
	});

	test("rejects a missing path with 400", async () => {
		const res = await post({});
		expect(res.status).toBe(400);
	});

	test("rejects a path containing a .. segment with 400", async () => {
		const res = await post({ path: `${tmpRoot}/a/../b` });
		expect(res.status).toBe(400);
		expect(fs.existsSync(path.join(tmpRoot, "b"))).toBe(false);
	});

	test("returns 400 for a non-JSON body", async () => {
		const res = await post("not json");
		expect(res.status).toBe(400);
	});

	test("returns 404 when the parent directory does not exist", async () => {
		const target = path.join(tmpRoot, "missing-parent", "child");
		const res = await post({ path: target });
		expect(res.status).toBe(404);
	});

	test("returns 403 when the parent is outside the allowed root", async () => {
		const outside = await fse.mkdtemp(path.join(os.tmpdir(), "omp-deck-mkdir-outside-"));
		try {
			const target = path.join(outside, "child");
			const res = await post({ path: target });
			expect(res.status).toBe(403);
			expect(fs.existsSync(target)).toBe(false);
		} finally {
			await fse.rm(outside, { recursive: true, force: true });
		}
	});

	test("returns 403 for a symlinked parent that escapes the allowed root", async () => {
		const outside = await fse.mkdtemp(path.join(os.tmpdir(), "omp-deck-mkdir-outside-"));
		try {
			const link = path.join(tmpRoot, "escape-link");
			fs.symlinkSync(outside, link);
			const target = path.join(link, "child");
			const res = await post({ path: target });
			expect(res.status).toBe(403);
			expect(fs.existsSync(path.join(outside, "child"))).toBe(false);
		} finally {
			await fse.rm(outside, { recursive: true, force: true });
		}
	});

	test("allows a target under a symlinked tmp root (macOS /var → /private/var)", async () => {
		// macOS tmpdir() lives under /var, a symlink to /private/var — the raw
		// HOME can therefore contain a symlinked segment while the route
		// realpaths the parent. Regression for the macOS 403 failure.
		const parent = await fse.mkdtemp(path.join(os.tmpdir(), "omp-deck-symlinked-"));
		try {
			const link = path.join(parent, "tmp");
			await fse.symlink(parent, link);
			const rawTmpRoot = path.join(link, "real-home");
			await fse.mkdir(rawTmpRoot);
			process.env.HOME = rawTmpRoot;
			const target = path.join(rawTmpRoot, "new-folder");
			const res = await post({ path: target });
			expect(res.status).toBe(200);
			expect(fs.existsSync(target)).toBe(true);
		} finally {
			await fse.rm(parent, { recursive: true, force: true });
		}
	});

	test("returns 409 when the target already exists", async () => {
		const target = path.join(tmpRoot, "existing");
		fs.mkdirSync(target);
		const res = await post({ path: target });
		expect(res.status).toBe(409);
	});

	test("returns 403 for non-loopback requests", async () => {
		const res = await app.request("http://not-loopback.example.com/fs/mkdir", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ path: path.join(tmpRoot, "x") }),
		});
		expect(res.status).toBe(403);
		const json = (await res.json()) as { error?: string };
		expect(json.error).toMatch(/loopback/);
	});
});
