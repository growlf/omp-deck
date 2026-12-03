/**
 * /api/agents — subagent persona enumeration + management.
 *
 * - `GET /api/agents` lists every agent definition under
 *   `~/.omp/agent/agents/` (or the configured agent dir).
 * - `GET /api/agents/:id` returns one agent's body. `id` is the server-issued
 *   opaque identifier carried on every list row; clients never construct it.
 * - `POST /api/agents` creates a new agent (201).
 * - `PUT /api/agents/:id` rewrites frontmatter + body (200).
 * - `DELETE /api/agents/:id` removes the agent file (200).
 */

import { Hono } from "hono";

import { logger } from "./log.ts";
import type { AgentsService } from "./agents-service.ts";

const log = logger("routes:agents");

export function buildAgentsRouter(service: AgentsService): Hono {
	const app = new Hono();

	app.get("/agents", async (c) => {
		try {
			return c.json(await service.listAgents());
		} catch (err) {
			log.error("listAgents failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.get("/agents/:id", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "id is required" }, 400);
		try {
			const detail = await service.getAgentDetail(id);
			if (!detail) return c.json({ error: "agent not found" }, 404);
			return c.json(detail);
		} catch (err) {
			const status = (err as { status?: number }).status ?? 500;
			if (status === 400 || status === 404) {
				return c.json({ error: String(err) }, status as 400);
			}
			log.error("getAgentDetail failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.post("/agents", async (c) => {
		let body: Record<string, unknown>;
		try {
			body = await c.req.json<Record<string, unknown>>();
		} catch {
			return c.json({ error: "invalid JSON body" }, 400);
		}
		try {
			const item = await service.createAgent({
				name: typeof body.name === "string" ? body.name : "",
				description: typeof body.description === "string" ? body.description : undefined,
				tools: Array.isArray(body.tools) ? body.tools.filter((t): t is string => typeof t === "string") : undefined,
				model: typeof body.model === "string" ? body.model : undefined,
				thinkingLevel: typeof body.thinkingLevel === "string" ? body.thinkingLevel : undefined,
				body: typeof body.body === "string" ? body.body : undefined,
			});
			return c.json({ item }, 201);
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 409) return c.json({ error: String(err) }, 409);
			if (status === 400) return c.json({ error: String(err) }, 400);
			log.error("createAgent failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.put("/agents/:id", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "id is required" }, 400);
		let body: Record<string, unknown>;
		try {
			body = await c.req.json<Record<string, unknown>>();
		} catch {
			return c.json({ error: "invalid JSON body" }, 400);
		}
		try {
			const item = await service.updateAgent(id, {
				name: typeof body.name === "string" ? body.name : undefined,
				description: typeof body.description === "string" ? body.description : undefined,
				tools: Array.isArray(body.tools) ? body.tools.filter((t): t is string => typeof t === "string") : undefined,
				model: typeof body.model === "string" ? body.model : undefined,
				thinkingLevel: typeof body.thinkingLevel === "string" ? body.thinkingLevel : undefined,
				body: typeof body.body === "string" ? body.body : undefined,
			});
			return c.json({ item });
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 404 || status === 400) return c.json({ error: String(err) }, status as 400);
			log.error("updateAgent failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	app.delete("/agents/:id", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "id is required" }, 400);
		try {
			await service.deleteAgent(id);
			return c.json({ ok: true });
		} catch (err) {
			const status = (err as { status?: number }).status;
			if (status === 404 || status === 400) return c.json({ error: String(err) }, status as 400);
			log.error("deleteAgent failed", err);
			return c.json({ error: String(err) }, 500);
		}
	});

	return app;
}
