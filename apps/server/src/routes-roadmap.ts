/**
 * /api/roadmap — read-only view of the repo-root ROADMAP.md.
 *
 * Single route; the roadmap is a single markdown file. The file is re-read on
 * every request — no caching, no watcher (unlike the KB and memory services).
 */

import { Hono } from "hono";

import { logger } from "./log.ts";

import type { RoadmapService } from "./roadmap-service.ts";

const log = logger("routes:roadmap");

export function buildRoadmapRouter(service: RoadmapService): Hono {
	const app = new Hono();

	app.get("/roadmap", async (c) => {
		try {
			const body = await service.read();
			return c.json(body);
		} catch (err) {
			log.error("read failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	return app;
}
