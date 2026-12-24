/**
 * Picker/dispatch consistency tests for routes-slash-commands.ts.
 *
 * The picker merges deck-native + SDK builtins + live extension commands +
 * user/project .md files. Dispatch order (ws.ts) is deck → extension → sdk,
 * so extension entries must NOT shadow deck-native/builtin entries on name
 * collision; user/project .md files still shadow extensions.
 */
import { describe, expect, it } from "bun:test";

import type { AgentBridge } from "./bridge/types.ts";
import { buildSlashCommandsRouter } from "./routes-slash-commands.ts";

function makeBridge(
	commands: Array<{ name: string; scope: "extension"; description?: string }>,
): AgentBridge {
	const handle = {
		listExtensionCommands: () => commands,
	};
	return {
		getSession: (id: string) => (id === "s1" ? handle : undefined),
	} as unknown as AgentBridge;
}

interface SlashCommandFixture {
	name: string;
	scope: string;
	description?: string;
}

interface SlashCommandsBody {
	commands: SlashCommandFixture[];
}

async function jsonBody(res: Response): Promise<SlashCommandsBody> {
	return (await res.json()) as SlashCommandsBody;
}

describe("buildSlashCommandsRouter", () => {
	it("lists live extension commands with scope extension", async () => {
		const router = buildSlashCommandsRouter(
			makeBridge([{ name: "kb-search", scope: "extension", description: "Search the KB" }]),
		);
		const res = await router.request("/slash-commands?sessionId=s1");
		expect(res.status).toBe(200);
		const body = await jsonBody(res);
		const entry = body.commands.find((c) => c.name === "kb-search");
		expect(entry?.scope).toBe("extension");
		expect(entry?.description).toBe("Search the KB");
	});

	it("does not list extension commands without a sessionId", async () => {
		const router = buildSlashCommandsRouter(
			makeBridge([{ name: "kb-search", scope: "extension" }]),
		);
		const res = await router.request("/slash-commands");
		const body = await jsonBody(res);
		expect(body.commands.filter((c) => c.scope === "extension")).toHaveLength(0);
	});

	it("deck-native commands win on name over extension entries", async () => {
		const router = buildSlashCommandsRouter(
			makeBridge([{ name: "task add", scope: "extension" }]),
		);
		const res = await router.request("/slash-commands?sessionId=s1");
		const body = await jsonBody(res);
		const entry = body.commands.find((c) => c.name === "task add");
		expect(entry?.scope).toBe("deck");
	});
});
