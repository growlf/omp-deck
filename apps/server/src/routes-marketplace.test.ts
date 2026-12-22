/**
 * Route-level stub tests for routes-marketplace.ts.
 *
 * The real MarketplaceService lazily constructs the SDK MarketplaceManager
 * against the ambient registry paths (getMarketplacesRegistryPath() etc.),
 * which are unverified here and must not touch the host's real marketplace
 * state — so these tests inject a stub cast as MarketplaceService and assert
 * the route layer's contract: validation short-circuits (400), error → 500
 * with an error message, success → 200 (+ ok / installed / marketplace).
 */
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";

import type { MarketplaceService } from "./marketplace-service.ts";
import { buildMarketplaceRouter } from "./routes-marketplace.ts";

interface StubState {
	installCalls: Array<{ name: string; marketplace: string; scope?: string; force?: boolean }>;
	uninstallCalls: Array<{ id: string; scope?: string }>;
	addCalls: string[];
	removeCalls: string[];
}

function makeStub(state: StubState, mode: "ok" | "fail" = "ok"): MarketplaceService {
	const service = {
		listCatalog: async () => {
			if (mode === "fail") throw new Error("registry unavailable");
			return { sources: [], catalog: [], installed: [] };
		},
		install: async (input: { name: string; marketplace: string; scope?: string; force?: boolean }) => {
			state.installCalls.push(input);
			if (mode === "fail") throw new Error("install failed");
			return {
				id: `${input.name}@${input.marketplace}`,
				name: input.name,
				marketplace: input.marketplace,
				scope: input.scope ?? "user",
				version: "1.0.0",
				installedAt: "2026-12-21T00:00:00Z",
				installPath: `/tmp/stub-installs/${input.name}`,
			};
		},
		uninstall: async (input: { id: string; scope?: string }) => {
			state.uninstallCalls.push(input);
			if (mode === "fail") throw new Error("uninstall failed");
			return { ok: true };
		},
		refresh: async () => {
			if (mode === "fail") throw new Error("refresh failed");
			return { ok: true };
		},
		addMarketplace: async (source: string) => {
			state.addCalls.push(source);
			if (mode === "fail") throw new Error("addMarketplace failed");
			return {
				name: "stub-marketplace",
				sourceType: "local",
				sourceUri: source,
				updatedAt: "2026-12-21T00:00:00Z",
			};
		},
		removeMarketplace: async (name: string) => {
			state.removeCalls.push(name);
			if (mode === "fail") throw new Error("removeMarketplace failed");
			return { ok: true };
		},
	};
	return service as unknown as MarketplaceService;
}

function makeApp(state: StubState, mode: "ok" | "fail" = "ok"): Hono {
	const app = new Hono();
	app.route("/", buildMarketplaceRouter(makeStub(state, mode)));
	return app;
}

function makeState(): StubState {
	return {
		installCalls: [],
		uninstallCalls: [],
		addCalls: [],
		removeCalls: [],
	};
}

function jsonRequest(method: string, body?: unknown) {
	return {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	} as const;
}

describe("GET /marketplace", () => {
	test("returns the catalog body on success", async () => {
		const app = makeApp(makeState());
		const res = await app.request("/marketplace");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { sources: unknown[]; catalog: unknown[]; installed: unknown[] };
		expect(body.sources).toEqual([]);
		expect(body.catalog).toEqual([]);
		expect(body.installed).toEqual([]);
	});

	test("returns 500 with the error message when the service throws", async () => {
		const app = makeApp(makeState(), "fail");
		const res = await app.request("/marketplace");
		expect(res.status).toBe(500);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("registry unavailable");
	});
});

describe("POST /marketplace/install", () => {
	test("rejects a malformed JSON body with 400", async () => {
		const app = makeApp(makeState());
		const res = await app.request("/marketplace/install", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "not-json",
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("invalid json");
	});

	test("rejects a missing name or marketplace with 400", async () => {
		const app = makeApp(makeState());
		for (const body of [{}, { name: "x" }, { marketplace: "y" }]) {
			const res = await app.request("/marketplace/install", jsonRequest("POST", body));
			expect(res.status).toBe(400);
			const json = (await res.json()) as { error: string };
			expect(json.error).toBe("name and marketplace are required");
		}
	});

	test("installs and returns the installed plugin", async () => {
		const state = makeState();
		const app = makeApp(state);
		const res = await app.request("/marketplace/install", jsonRequest("POST", { name: "demo", marketplace: "local", scope: "user" }));
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean; installed: { name: string; marketplace: string; scope: string } };
		expect(body.ok).toBe(true);
		expect(body.installed.name).toBe("demo");
		expect(body.installed.marketplace).toBe("local");
		expect(body.installed.scope).toBe("user");
		expect(state.installCalls).toHaveLength(1);
		expect(state.installCalls[0]!.name).toBe("demo");
		expect(state.installCalls[0]!.marketplace).toBe("local");
	});

	test("returns 500 when the service throws", async () => {
		const app = makeApp(makeState(), "fail");
		const res = await app.request("/marketplace/install", jsonRequest("POST", { name: "demo", marketplace: "local" }));
		expect(res.status).toBe(500);
	});
});

describe("POST /marketplace/uninstall", () => {
	test("rejects a missing id with 400", async () => {
		const app = makeApp(makeState());
		const res = await app.request("/marketplace/uninstall", jsonRequest("POST", {}));
		expect(res.status).toBe(400);
	});

	test("uninstalls and returns ok", async () => {
		const state = makeState();
		const app = makeApp(state);
		const res = await app.request("/marketplace/uninstall", jsonRequest("POST", { id: "demo@local", scope: "user" }));
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean };
		expect(body.ok).toBe(true);
		expect(state.uninstallCalls).toHaveLength(1);
		expect(state.uninstallCalls[0]!.id).toBe("demo@local");
	});

	test("returns 500 when the service throws", async () => {
		const app = makeApp(makeState(), "fail");
		const res = await app.request("/marketplace/uninstall", jsonRequest("POST", { id: "demo@local" }));
		expect(res.status).toBe(500);
	});
});

describe("POST /marketplace/refresh", () => {
	test("returns ok on success", async () => {
		const app = makeApp(makeState());
		const res = await app.request("/marketplace/refresh", { method: "POST" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean };
		expect(body.ok).toBe(true);
	});

	test("returns 500 when the service throws", async () => {
		const app = makeApp(makeState(), "fail");
		const res = await app.request("/marketplace/refresh", { method: "POST" });
		expect(res.status).toBe(500);
	});
});

describe("POST /marketplaces", () => {
	test("rejects a missing source with 400", async () => {
		const app = makeApp(makeState());
		const res = await app.request("/marketplaces", jsonRequest("POST", {}));
		expect(res.status).toBe(400);
	});

	test("adds the marketplace and returns it", async () => {
		const state = makeState();
		const app = makeApp(state);
		const res = await app.request("/marketplaces", jsonRequest("POST", { source: "../local-marketplace" }));
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean; marketplace: { sourceUri: string } };
		expect(body.ok).toBe(true);
		expect(body.marketplace.sourceUri).toBe("../local-marketplace");
		expect(state.addCalls).toEqual(["../local-marketplace"]);
	});

	test("returns 500 when the service throws", async () => {
		const app = makeApp(makeState(), "fail");
		const res = await app.request("/marketplaces", jsonRequest("POST", { source: "../local-marketplace" }));
		expect(res.status).toBe(500);
	});
});

describe("DELETE /marketplaces/:name", () => {
	test("removes the marketplace and returns ok", async () => {
		const state = makeState();
		const app = makeApp(state);
		const res = await app.request("/marketplaces/local", { method: "DELETE" });
		expect(res.status).toBe(200);
		const body = (await res.json()) as { ok: boolean };
		expect(body.ok).toBe(true);
		expect(state.removeCalls).toEqual(["local"]);
	});

	test("returns 500 when the service throws", async () => {
		const app = makeApp(makeState(), "fail");
		const res = await app.request("/marketplaces/local", { method: "DELETE" });
		expect(res.status).toBe(500);
	});
});
