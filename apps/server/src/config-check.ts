/**
 * Configuration check — advisory, read-only validation of the deck's
 * existing settings. Never writes state; the screen is a "review what's
 * there" view. The per-item shape is shared by the first-run gate (flag
 * missing + config exists → this screen, not the full wizard) and the
 * Settings "Run configuration check" button (advisory re-trigger).
 */
import { existsSync, readdirSync, statSync, accessSync, constants } from "node:fs";
import { resolveSdkAgentDir } from "./sdk-agent-dir.ts";
import * as path from "node:path";
import type { Config } from "./config.ts";
import { getPluginsCacheDir } from "@oh-my-pi/pi-coding-agent/extensibility/plugins/marketplace";
import type { ConfigCheckItem, ConfigCheckResult, ConfigCheckStatus } from "@omp-deck/protocol";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import { getDeckAuthStorage, getDeckModelRegistry } from "./auth-singleton.ts";
import { resolveKbRoot } from "./kb-service.ts";
import { readStartCommand } from "./orientation-store.ts";
import { logger } from "./log.ts";

const log = logger("config-check");

/** Providers whose auth is discovered via a catalog refresh rather than an API-key probe. */
const DISCOVERABLE_PROVIDERS: Record<string, true> = {
	ollama: true,
	"llama.cpp": true,
	"lm-studio": true,
	"openai-models-list": true,
};

/** Cloud providers we can probe with a minimal authed request. Key format per provider. */
const CLOUD_PROBES: Record<string, { url: string; headers: (key: string) => Record<string, string> }> = {
	anthropic: {
		url: "https://api.anthropic.com/v1/models",
		headers: (key) => ({
			"x-api-key": key,
			"anthropic-version": "2023-06-01",
		}),
	},
	openai: {
		url: "https://api.openai.com/v1/models",
		headers: (key) => ({ authorization: `Bearer ${key}` }),
	},
	groq: {
		url: "https://api.groq.com/openai/v1/models",
		headers: (key) => ({ authorization: `Bearer ${key}` }),
	},
	xai: {
		url: "https://api.x.ai/v1/models",
		headers: (key) => ({ authorization: `Bearer ${key}` }),
	},
	openrouter: {
		url: "https://openrouter.ai/api/v1/models",
		headers: (key) => ({ authorization: `Bearer ${key}` }),
	},
};

const PROBE_TIMEOUT_MS = 8000;

interface ProbeOutcome {
	ok: true;
	value: string;
}
interface ProbeFailure {
	ok: false;
	reason: string;
}
type ProbeResult = ProbeOutcome | ProbeFailure;

/** Race a promise against a wall-clock deadline. The inner value is preserved on success. */
function within(ms: number, promise: Promise<unknown>): Promise<ProbeResult> {
	const { promise: deadline, resolve: resolveDeadline } = Promise.withResolvers<ProbeFailure>();
	const timer = setTimeout(() => resolveDeadline({ ok: false, reason: "timed out" }), ms);
	return Promise.race([
		promise.then(
			(value): ProbeOutcome => ({ ok: true, value: String(value) }),
			(err): ProbeFailure => ({ ok: false, reason: err instanceof Error ? err.message : String(err) }),
		),
		deadline,
	]).finally(() => clearTimeout(timer));
}

async function probeCloudProvider(id: string, apiKey: string): Promise<{ status: ConfigCheckStatus; detail: string }> {
	const probe = CLOUD_PROBES[id];
	if (!probe) return { status: "warn", detail: "no probe defined — run a chat to verify" };
	try {
		const result = await within(PROBE_TIMEOUT_MS, fetch(probe.url, {
			headers: probe.headers(apiKey),
		}).then(async (res) => {
			if (res.ok) return "ok";
			if (res.status === 401 || res.status === 403) return "auth-failed";
			return `http-${res.status}`;
		}));
		if (result.ok === false) return { status: "warn", detail: `unreachable: ${result.reason}` };
		if (result.value === "auth-failed") return { status: "problem", detail: "HTTP 401/403 — credential rejected" };
		if (result.value === "ok") return { status: "ok", detail: "auth probe returned 200" };
		return { status: "warn", detail: `HTTP probe returned ${result.value}` };
	} catch (err) {
		return { status: "warn", detail: err instanceof Error ? err.message : String(err) };
	}
}

async function checkDiscoverableProvider(registry: ModelRegistry, id: string): Promise<{ status: ConfigCheckStatus; detail: string }> {
	try {
		const result = await within(PROBE_TIMEOUT_MS, registry.refreshProvider(id, "online"));
		if (result.ok === false) return { status: "warn", detail: `discover failed: ${result.reason}` };
		return { status: "ok", detail: "discovery succeeded" };
	} catch (err) {
		return { status: "warn", detail: err instanceof Error ? err.message : String(err) };
	}
}

export async function runConfigCheck(config: Config): Promise<ConfigCheckResult> {
	const generatedAt = new Date().toISOString();

	// ── KB ──────────────────────────────────────────────────────────────────
	const kbRoot = resolveKbRoot();
	let kbStatus: ConfigCheckStatus = "ok";
	let kbDetail: string;
	let kbRecommendation: string | undefined;

	if (existsSync(kbRoot)) {
		const st = statSync(kbRoot);
		if (!st.isDirectory()) {
			kbStatus = "problem";
			kbDetail = `KB root is not a directory: ${kbRoot}`;
			kbRecommendation = "point OMP_DECK_KB_ROOT at an actual directory";
		} else {
			let mdCount = 0;
			let walkErrors = 0;
			const walk = (dir: string, depth: number) => {
				if (depth > 6 || mdCount > 5000) return;
				let entries: string[];
				try {
					entries = readdirSync(dir);
				} catch {
					walkErrors += 1;
					return;
				}
				for (const entry of entries) {
					const full = path.join(dir, entry);
					let entryStat: ReturnType<typeof statSync>;
					try {
						entryStat = statSync(full);
					} catch {
						walkErrors += 1;
						continue;
					}
					if (entryStat.isDirectory()) walk(full, depth + 1);
					else if (entry.toLowerCase().endsWith(".md")) mdCount += 1;
				}
			};
			walk(kbRoot, 0);
			let writable = true;
			try {
				accessSync(kbRoot, constants.W_OK);
			} catch {
				writable = false;
			}

			if (!writable) {
				kbStatus = "warn";
				kbRecommendation = "read-only mount — seeding new stubs will fail; point at a writable path";
			}
			if (mdCount === 0) {
				kbStatus = "warn";
				kbRecommendation = "no markdown files found — seed the system folder or point at the real KB";
			}
			kbDetail = `${mdCount} markdown file${mdCount === 1 ? "" : "s"} · ${writable ? "writable" : "read-only"}${walkErrors > 0 ? ` · ${walkErrors} unreadable` : ""}`;
		}
	} else {
		kbStatus = "problem";
		kbDetail = `KB does not exist: ${kbRoot}`;
		kbRecommendation = "create the KB (or point OMP_DECK_KB_ROOT at an existing one)";
	}

	const kbItem: ConfigCheckItem = {
		id: "kb",
		title: "Knowledge base",
		status: kbStatus,
		detail: kbDetail,
		...(kbRecommendation ? { recommendation: kbRecommendation } : {}),
	};

	// ── Providers ───────────────────────────────────────────────────────────
	const auth = await getDeckAuthStorage();
	const all = auth.credentials.all();
	const providerIds = Object.keys(all);

	let providersStatus: ConfigCheckStatus = "ok";
	let providersDetail: string;
	let providersRecommendation: string | undefined;

	if (providerIds.length === 0) {
		providersStatus = "warn";
		providersDetail = "no providers configured";
		providersRecommendation = "add a provider — OpenRouter's `:free` models need no card (sign up at openrouter.ai) and are the free default; Groq's free tier and a local Ollama server also work";
	} else {
		const registry = await getDeckModelRegistry();
		const perProvider: string[] = [];
		let worst: ConfigCheckStatus = "ok";

		for (const id of providerIds) {
			const hasAuth = auth.credentials.has(id);
			if (!hasAuth) {
				perProvider.push(`${id}: warn (missing auth)`);
				if (worst !== "problem") worst = "warn";
				continue;
			}
			if (DISCOVERABLE_PROVIDERS[id]) {
				const result = await checkDiscoverableProvider(registry, id);
				perProvider.push(`${id}: ${result.status} (${result.detail})`);
				if (result.status === "problem") worst = "problem";
				else if (result.status === "warn" && worst !== "problem") worst = "warn";
			} else if (CLOUD_PROBES[id]) {
				const apiKey = await auth.keys.get(id);
				if (!apiKey) {
					perProvider.push(`${id}: warn (no API key)`);
					if (worst !== "problem") worst = "warn";
					continue;
				}
				const result = await probeCloudProvider(id, apiKey);
				perProvider.push(`${id}: ${result.status} (${result.detail})`);
				if (result.status === "problem") worst = "problem";
				else if (result.status === "warn" && worst !== "problem") worst = "warn";
			} else {
				perProvider.push(`${id}: warn (no probe — run a chat)`);
				if (worst !== "problem") worst = "warn";
			}
		}

		providersStatus = worst;
		providersDetail = perProvider.join(" · ");
		if (worst !== "ok") {
			providersRecommendation = "review each provider above — re-login (OAuth) or refresh the API key, then re-run this check";
		}
	}

	const providersItem: ConfigCheckItem = {
		id: "providers",
		title: "Providers",
		status: providersStatus,
		detail: providersDetail,
		...(providersRecommendation ? { recommendation: providersRecommendation } : {}),
	};

	// ── Start command ───────────────────────────────────────────────────────
	const startCommand = readStartCommand();
	const commandStatus: ConfigCheckStatus = startCommand.exists ? "ok" : "warn";
	const commandItem: ConfigCheckItem = {
		id: "command",
		title: "Start command",
		status: commandStatus,
		detail: startCommand.exists ? "start.md found" : "start.md missing",
		...(startCommand.exists ? {} : { recommendation: "add ~/.omp/agent/commands/start.md — the deck uses it as a standing briefing" }),
	};

	// ── Skills ──────────────────────────────────────────────────────────────
	const skillRoots = [
		path.join(resolveSdkAgentDir(), "skills"),
		path.join(config.defaultCwd, ".omp", "skills"),
		getPluginsCacheDir(),
	];
	let skillCount = 0;
	let skillRootWarnings = 0;
	for (const root of skillRoots) {
		try {
			if (existsSync(root) && statSync(root).isDirectory()) {
				skillCount += readdirSync(root).length;
			}
		} catch {
			skillRootWarnings += 1;
		}
	}
	const skillsStatus: ConfigCheckStatus = skillCount === 0 && skillRootWarnings > 0 ? "warn" : "ok";
	const skillsItem: ConfigCheckItem = {
		id: "skills",
		title: "Skills",
		status: skillsStatus,
		detail: skillCount === 0
			? "no skills found"
			: `${skillCount} skill${skillCount === 1 ? "" : "s"} across ${skillRoots.length} root${skillRoots.length === 1 ? "" : "s"}`,
		...(skillCount === 0 ? { recommendation: "install skills (marketplace or ~/.omp/agent/skills) — the deck loads them at startup" } : {}),
	};

	const items = [kbItem, providersItem, commandItem, skillsItem];
	const verdict: ConfigCheckResult["verdict"] = items.some((i) => i.status !== "ok") ? "issues" : "ok";

	return { generatedAt, items, verdict };
}
