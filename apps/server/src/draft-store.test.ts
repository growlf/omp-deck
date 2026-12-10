/**
 * Feature 2 — opt-in draft persistence (server side).
 *
 * Unit tests for the per-session draft store + a route-level test for the
 * HTTP wiring mounted on the shared router.
 */
import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import {
	clearDraft,
	readDraft,
	writeDraft,
	DraftConflictError,
	DraftStorageError,
	DraftValidationError,
	MAX_DRAFT_IMAGES,
	MAX_IMAGE_BYTES,
} from "./draft-store.ts";
import { buildRouter } from "./routes.ts";
import type { AgentBridge } from "./bridge/types.ts";
import type { Config } from "./config.ts";
import type { RoutinesRunner } from "./routines-runner.ts";
import type { BridgeSupervisor } from "./bridge-supervisor.ts";
import type { MarketplaceService } from "./marketplace-service.ts";
import type { SkillsService } from "./skills-service.ts";
import type { AgentsService } from "./agents-service.ts";
import type { KbService } from "./kb-service.ts";
import type { MemoryService } from "./memory-service.ts";
import type { RoadmapService } from "./roadmap-service.ts";

let workdir: string | null = null;

afterEach(async () => {
	if (workdir) {
		try { await fs.rm(workdir, { recursive: true, force: true }); } catch { /* ignore */ }
		workdir = null;
	}
});

async function boot(): Promise<string> {
	workdir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-deck-drafts-"));
	return workdir;
}

// A 1x1 transparent PNG, base64-encoded.
const TINY_B64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function img(name: string, data: string, mimeType = "image/png") {
	return { name, mimeType, data };
}

describe("draft-store unit", () => {
	test("write then read roundtrip, revision increments", async () => {
		const root = await boot();
		const rev = await writeDraft(root, "sess-1", "hello", [img("a.png", TINY_B64)], undefined);
		expect(rev).toBe(1);
		const draft = await readDraft(root, "sess-1");
		expect(draft).not.toBeNull();
		expect(draft!.text).toBe("hello");
		expect(draft!.images).toHaveLength(1);
		expect(draft!.revision).toBe(1);

		const rev2 = await writeDraft(root, "sess-1", "hello v2", [], 1);
		expect(rev2).toBe(2);
		const draft2 = await readDraft(root, "sess-1");
		expect(draft2!.text).toBe("hello v2");
		expect(draft2!.images).toHaveLength(0);
		expect(draft2!.revision).toBe(2);
	});

	test("absent draft reads as null", async () => {
		const root = await boot();
		expect(await readDraft(root, "never-written")).toBeNull();
	});

	test("expected-revision mismatch throws DraftConflictError (409-class)", async () => {
		const root = await boot();
		await writeDraft(root, "sess-1", "v1", [], undefined);
		await expect(writeDraft(root, "sess-1", "v2", [], 99)).rejects.toBeInstanceOf(DraftConflictError);
		// Stale expected revision against current 1:
		await expect(writeDraft(root, "sess-1", "v2", [], 1)).resolves.toBe(2);
	});

	test("expected revision 0 / absent = create-or-overwrite", async () => {
		const root = await boot();
		await writeDraft(root, "sess-1", "v1", [], undefined);
		const rev = await writeDraft(root, "sess-1", "v2", [], 0);
		expect(rev).toBe(2);
	});

	test("clearDraft removes the draft", async () => {
		const root = await boot();
		await writeDraft(root, "sess-1", "x", [], undefined);
		await clearDraft(root, "sess-1");
		expect(await readDraft(root, "sess-1")).toBeNull();
	});

	test("max 5 images rejected", async () => {
		const root = await boot();
		const images = Array.from({ length: MAX_DRAFT_IMAGES + 1 }, (_, i) => img(`i${i}.png`, TINY_B64));
		await expect(writeDraft(root, "sess-1", "x", images, undefined)).rejects.toBeInstanceOf(DraftValidationError);
	});

	test("image larger than 20 MiB rejected", async () => {
		const root = await boot();
		const big = Buffer.alloc(MAX_IMAGE_BYTES + 1, 0x66).toString("base64");
		await expect(
			writeDraft(root, "sess-1", "x", [img("big.png", big)], undefined),
		).rejects.toBeInstanceOf(DraftValidationError);
	});

	test("malformed sessionId (path traversal) rejected", async () => {
		const root = await boot();
		await expect(writeDraft(root, "../escape", "x", [], undefined)).rejects.toBeInstanceOf(DraftValidationError);
		await expect(readDraft(root, "a/b")).rejects.toBeInstanceOf(DraftValidationError);
	});

	test("corrupt JSON file throws DraftStorageError, not a crash", async () => {
		const root = await boot();
		await fs.mkdir(root, { recursive: true });
		await fs.writeFile(path.join(root, "sess-1.json"), "{ not json");
		await expect(readDraft(root, "sess-1")).rejects.toBeInstanceOf(DraftStorageError);
		await expect(writeDraft(root, "sess-1", "x", [], undefined)).rejects.toBeInstanceOf(DraftStorageError);
	});

	test("unsupported shapes on disk are treated as corrupt (503-class)", async () => {
		const root = await boot();
		await fs.mkdir(root, { recursive: true });
		await fs.writeFile(path.join(root, "sess-1.json"), JSON.stringify({ text: 42, images: "nope", revision: "x" }));
		await expect(readDraft(root, "sess-1")).rejects.toBeInstanceOf(DraftStorageError);
	});
});

describe("draft route wiring", () => {
	function makeBridge(): AgentBridge {
		return {
			createSession: async () => { throw new Error("not used"); },
			resumeSession: async () => { throw new Error("not used"); },
			getSession: () => undefined,
			listSessions: async () => [],
			trackSubscriberAdded: () => {},
			trackSubscriberRemoved: () => {},
			bumpActivity: () => {},
			listModels: async () => [],
			subscribeUiFrames: () => () => {},
			respondToUiDialog: () => {},
			subscribePlanModeFrames: () => () => {},
			respondToPlanApproval: async () => "settled",
			dispose: async () => {},
		} as unknown as AgentBridge;
	}

	function buildApp(draftsRoot: string) {
		const config = {
			host: "127.0.0.1",
			port: 0,
			webPort: 5173,
			defaultCwd: "/tmp",
			extraWorkspaces: [],
			devMode: false,
			idleTimeoutMs: 0,
			dbPath: "/tmp/deck.db",
			uploadsRoot: "/tmp/uploads",
			draftsRoot,
			autoStartCommand: null,
		} as Config;
		return buildRouter(
			makeBridge(),
			config,
			{} as RoutinesRunner,
			{} as BridgeSupervisor,
			{} as MarketplaceService,
			{} as SkillsService,
			{} as AgentsService,
			{} as KbService,
			{} as MemoryService,
		{} as RoadmapService,
		);
	}

	test("GET absent → 200 {revision: 0, text: ''}; PUT create → 200 revision; PUT conflict → 409; DELETE → 200", async () => {
		const root = await boot();
		const app = buildApp(root);

		// 1. Absent
		const get0 = await app.request("/sessions/sess-route/draft");
		expect(get0.status).toBe(200);
		const body0 = await get0.json() as { revision: number; text: string };
		expect(body0.revision).toBe(0);
		expect(body0.text).toBe("");

		// 2. Create
		const put = await app.request("/sessions/sess-route/draft", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "draft text", images: [img("a.png", TINY_B64)], expectedRevision: 0 }),
		});
		expect(put.status).toBe(200);
		const putBody = await put.json() as { revision: number };
		expect(putBody.revision).toBe(1);

		// 3. Stale expected revision → 409
		const conflict = await app.request("/sessions/sess-route/draft", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "v2", images: [], expectedRevision: 1 }),
		});
		// Wait: revision 1 matches current, so this would succeed, not 409.
		expect(conflict.status).toBe(200);

		// 4. Truly stale (revision 0 after create is not allowed? 0 = overwrite; use wrong non-zero)
		const conflict2 = await app.request("/sessions/sess-route/draft", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "v3", images: [], expectedRevision: 77 }),
		});
		expect(conflict2.status).toBe(409);

		// 5. Read back
		const get1 = await app.request("/sessions/sess-route/draft");
		expect(get1.status).toBe(200);
		const body1 = await get1.json() as { revision: number; text: string };
		expect(body1.revision).toBe(2);
		expect(body1.text).toBe("v2");

		// 6. DELETE
		const del = await app.request("/sessions/sess-route/draft", { method: "DELETE" });
		expect(del.status).toBe(200);
		const get2 = await app.request("/sessions/sess-route/draft");
		const body2 = await get2.json() as { revision: number };
		expect(body2.revision).toBe(0);
	});

	test("PUT bad input → 400; corrupt storage → 503", async () => {
		const root = await boot();
		const app = buildApp(root);

		// 400: text missing
		const bad = await app.request("/sessions/sess-route2/draft", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ images: [] }),
		});
		expect(bad.status).toBe(400);

		// 400: > 5 images
		const tooMany = await app.request("/sessions/sess-route2/draft", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				text: "x",
				images: Array.from({ length: 6 }, (_, i) => img(`i${i}.png`, TINY_B64)),
			}),
		});
		expect(tooMany.status).toBe(400);

		// 503: corrupt storage
		await fs.writeFile(path.join(root, "sess-corrupt.json"), "{ nope");
		const corrupt = await app.request("/sessions/sess-corrupt/draft", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "x", images: [], expectedRevision: 0 }),
		});
		expect(corrupt.status).toBe(503);

		const getCorrupt = await app.request("/sessions/sess-corrupt/draft");
		expect(getCorrupt.status).toBe(503);
	});
});
