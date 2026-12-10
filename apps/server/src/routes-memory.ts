/**
 * /api/memory — deck-managed flat-markdown store (facts/sessions/preferences).
 *
 * Memory is a living, per-day layer kept separate from the curated KB.
 * Filesystem-backed at OMP_DECK_MEMORY_ROOT (default ./data/memory/).
 */

import { Hono } from "hono";

import { logger } from "./log.ts";
import type { MemorySaveResult } from "@omp-deck/protocol";

import type { MemoryService } from "./memory-service.ts";

const log = logger("routes:memory");

export function buildMemoryRouter(service: MemoryService): Hono {
	const app = new Hono();

	app.get("/memory/status", async (c) => {
		try {
			const body = await service.getStatus();
			return c.json(body);
		} catch (err) {
			log.error("status failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/memory/init", async (c) => {
		try {
			const body = await service.initialize();
			return c.json(body);
		} catch (err) {
			log.error("init failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.get("/memory/tree", async (c) => {
		const subpath = c.req.query("path") ?? "";
		try {
			const body = await service.getTree(subpath);
			return c.json(body);
		} catch (err) {
			log.error("getTree failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.get("/memory/file", async (c) => {
		const subpath = c.req.query("path");
		if (!subpath) return c.json({ error: "path required" }, 400);
		try {
			const body = await service.getFile(subpath);
			if (!body) return c.json({ error: "not found" }, 404);
			return c.json(body);
		} catch (err) {
			log.error("getFile failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.put("/memory/file", async (c) => {
		const subpath = c.req.query("path");
		if (!subpath) return c.json({ error: "path required" }, 400);
		let body: { content?: unknown };
		try {
			body = (await c.req.json()) as { content?: unknown };
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (typeof body.content !== "string") {
			return c.json({ error: "content (string) required" }, 400);
		}
		try {
			const result = await service.saveFile(subpath, body.content, "update");
			return saveResultResponse(c, result);
		} catch (err) {
			log.error("PUT /memory/file failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/memory/file", async (c) => {
		const subpath = c.req.query("path");
		if (!subpath) return c.json({ error: "path required" }, 400);
		let body: { content?: unknown };
		try {
			body = (await c.req.json()) as { content?: unknown };
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (typeof body.content !== "string") {
			return c.json({ error: "content (string) required" }, 400);
		}
		try {
			const result = await service.saveFile(subpath, body.content, "create");
			return saveResultResponse(c, result);
		} catch (err) {
			log.error("POST /memory/file failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.get("/memory/search", async (c) => {
		const q = c.req.query("q");
		if (!q) return c.json({ error: "q required" }, 400);
		const limit = Number.parseInt(c.req.query("limit") ?? "20", 10);
		try {
			const body = await service.search(q, limit);
			return c.json(body);
		} catch (err) {
			log.error("search failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/memory/promote", async (c) => {
		let body: { path?: unknown; dest?: unknown; slug?: unknown };
		try {
			body = (await c.req.json()) as { path?: unknown; dest?: unknown; slug?: unknown };
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (typeof body.path !== "string" || !body.path.trim()) {
			return c.json({ error: "path (string) required" }, 400);
		}
		try {
			const result = await service.promote(
				body.path,
				typeof body.dest === "string" ? body.dest : undefined,
				typeof body.slug === "string" ? body.slug : undefined,
			);
			return c.json(result);
		} catch (err) {
			log.error("POST /memory/promote failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	return app;
}

function saveResultResponse(
	c: import("hono").Context,
	result: MemorySaveResult,
) {
	if (result.ok) return c.json(result);
	switch (result.reason) {
		case "not-found":
			return c.json(result, 404);
		case "conflict":
			return c.json(result, 409);
		case "invalid-kind":
			return c.json(result, 400);
		default:
			return c.json(result, 400);
	}
}
