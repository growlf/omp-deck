import { Hono } from "hono";
import { runConfigCheck } from "./config-check.ts";
import type { Config } from "./config.ts";

/**
 * Configuration check — advisory, read-only validation wired to the web
 * screen. Mirrors routes-onboarding.ts: the client hits one endpoint and
 * gets back a ConfigCheckResult; nothing here writes state.
 */
export function buildConfigCheckRouter(config: Config): Hono {
	const app = new Hono();

	app.get("/", async (c) => {
		const result = await runConfigCheck(config);
		return c.json(result);
	});

	return app;
}
