/**
 * /api/skills — skill enumeration across every omp provider.
 *
 * - `GET /api/skills?cwd=<abs>` lists every skill `loadCapability(skillCapability.id)`
 *   returns, native-first.
 * - `GET /api/skills/:id?cwd=<abs>` returns one skill's body + co-located files.
 *   `id` is the server-issued opaque identifier carried on every list row;
 *   clients never construct it from parts.
 * - `POST /api/skills` creates a skill under the deck-managed native root.
 * - `PUT /api/skills/:id` rewrites a native skill's frontmatter + body.
 * - `DELETE /api/skills/:id` removes a native skill directory.
 */

import { Hono } from "hono";

import { logger } from "./log.ts";
import type { SkillsService } from "./skills-service.ts";

const log = logger("routes:skills");

export function buildSkillsRouter(service: SkillsService): Hono {
	const app = new Hono();

	app.get("/skills", async (c) => {
		const cwd = c.req.query("cwd");
		try {
			const body = await service.listSkills(cwd);
			return c.json(body);
		} catch (err) {
			log.error(`listSkills failed`, err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/skills", async (c) => {
		let body: Record<string, unknown>;
		try {
			body = await c.req.json<Record<string, unknown>>();
		} catch {
			return c.json({ error: "invalid JSON body" }, 400);
		}
		try {
			const item = await service.createSkill({
				name: typeof body.name === "string" ? body.name : "",
				description: typeof body.description === "string" ? body.description : undefined,
				model: typeof body.model === "string" ? body.model : undefined,
				body: typeof body.body === "string" ? body.body : undefined,
			});
			return c.json({ item }, 201);
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 409) return c.json({ error: String(err) }, 409);
			if (status === 400) return c.json({ error: String(err) }, 400);
			log.error("createSkill failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.get("/skills/:id", async (c) => {
		const id = c.req.param("id");
		const cwd = c.req.query("cwd");
		if (!id) return c.json({ error: "id is required" }, 400);
		try {
			const detail = await service.getSkillDetail(id, cwd);
			if (!detail) return c.json({ error: "skill not found" }, 404);
			return c.json(detail);
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 400 || status === 404) return c.json({ error: String(err) }, status as 400);
			log.error(`getSkillDetail failed`, err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.put("/skills/:id", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "id is required" }, 400);
		let body: Record<string, unknown>;
		try {
			body = await c.req.json<Record<string, unknown>>();
		} catch {
			return c.json({ error: "invalid JSON body" }, 400);
		}
		try {
			const item = await service.updateSkill(id, {
				name: typeof body.name === "string" ? body.name : undefined,
				description: typeof body.description === "string" ? body.description : undefined,
				model: typeof body.model === "string" ? body.model : undefined,
				body: typeof body.body === "string" ? body.body : undefined,
			});
			return c.json({ item });
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 404 || status === 400) return c.json({ error: String(err) }, status as 400);
			log.error("updateSkill failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.delete("/skills/:id", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "id is required" }, 400);
		try {
			await service.deleteSkill(id);
			return c.json({ ok: true });
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 404 || status === 400) return c.json({ error: String(err) }, status as 400);
			log.error("deleteSkill failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	return app;
}
