/**
 * Onboarding state — detects whether a brand-new install should see
 * the first-run wizard, and persists the "they're done" flag so it
 * never re-triggers.
 *
 * The flag is the only signal:
 *
 *   - flag exists                            → settled (never show)
 *   - flag missing                           → needsOnboarding: true
 *
 * The web gate uses the same composite state plus `configExists` to
 * decide whether the wizard shows a bare setup path (no config yet) or
 * the config-check screen (existing config to accept/review).
 *
 * Composite read also enumerates whether any provider credentials are
 * present, the kb root path exists, and a `/start` command exists —
 * shared by the wizard and the config-check screen.
 */

import { accessSync, constants, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import * as path from "node:path";

import type { OnboardingState, OnboardingStateProvider } from "@omp-deck/protocol";

import { getDeckAuthStorage } from "./auth-singleton.ts";
import { getDataDir } from "./env-store.ts";
import { resolveKbRoot } from "./kb-service.ts";
import { logger } from "./log.ts";
import { readStartCommand } from "./orientation-store.ts";

const log = logger("onboarding");

const ONBOARDING_FILE = "onboarding.json";
const CURRENT_VERSION = 1;

interface OnboardingFlagFile {
	version: number;
	completedAt: string;
	skipped?: boolean;
}

function getFlagPath(): string {
	return path.join(getDataDir(), ONBOARDING_FILE);
}

/** Read the persisted flag, or undefined if not yet set. */
function readFlag(): OnboardingFlagFile | undefined {
	const p = getFlagPath();
	if (!existsSync(p)) return undefined;
	try {
		const raw = readFileSync(p, "utf8");
		const parsed = JSON.parse(raw) as OnboardingFlagFile;
		if (typeof parsed.version !== "number" || typeof parsed.completedAt !== "string") {
			log.warn(`onboarding flag at ${p} is malformed; treating as unset`);
			return undefined;
		}
		return parsed;
	} catch (err) {
		log.warn(`onboarding flag read failed (${p})`, err);
		return undefined;
	}
}

/** Persist the flag. Idempotent. */
function writeFlag(flag: OnboardingFlagFile): void {
	const p = getFlagPath();
	mkdirSync(path.dirname(p), { recursive: true });
	writeFileSync(p, `${JSON.stringify(flag, null, "\t")}\n`, "utf8");
}

/**
 * Inspect provider credentials. Returns the deck-relevant subset that
 * the wizard's "Connect provider" step needs to render tick marks.
 */
async function readProviders(): Promise<OnboardingStateProvider[]> {
	try {
		const auth = await getDeckAuthStorage();
		const all = auth.credentials.all() as Record<string, unknown>;
		const providers: OnboardingStateProvider[] = [];
		for (const [id, entry] of Object.entries(all)) {
			if (!entry) continue;
			const arr = Array.isArray(entry) ? entry : [entry];
			if (arr.length === 0) continue;
			const first = arr[0] as { type?: string } | undefined;
			const kind = first?.type === "oauth" ? "oauth" : "api-key";
			providers.push({ id, kind });
		}
		return providers;
	} catch (err) {
		log.warn("provider probe failed", err);
		return [];
	}
}

/**
 * Compose the full state object the wizard consumes on mount and after
 * each step. The flag alone decides `needsOnboarding`: the gate renders
 * the wizard (or the config check) whenever that flag is missing —
 * there is no returning-user heuristic and no silent settle.
 */
export async function getOnboardingState(): Promise<OnboardingState> {
	const existingFlag = readFlag();
	const providers = await readProviders();
	const kbRoot = resolveKbRoot();
	const kbExists = existsSync(kbRoot);
	let kbWritable = false;
	if (kbExists) {
		try {
			accessSync(kbRoot, constants.W_OK);
			kbWritable = true;
		} catch {
			kbWritable = false;
		}
	}
	const startCommandExists = readStartCommand().exists;
	const configExists = providers.length > 0 || kbExists || startCommandExists;

	if (existingFlag) {
		return {
			needsOnboarding: false,
			completedAt: existingFlag.completedAt,
			skipped: existingFlag.skipped ?? false,
			version: existingFlag.version,
			providers,
			kbRoot,
			kbExists,
			kbWritable,
			startCommandExists,
			configExists,
		};
	}

	return {
		needsOnboarding: true,
		completedAt: null,
		skipped: false,
		version: CURRENT_VERSION,
		providers,
		kbRoot,
		kbExists,
		kbWritable,
		startCommandExists,
		configExists,
	};
}

/**
 * Mark onboarding complete. `skipped` distinguishes "user walked
 * through and finished" from "user clicked Skip" — surfaced in the
 * state so the web layer can render the one-time "you can re-run
 * onboarding from Settings" toast for the skip case.
 */
export function markOnboardingComplete(skipped: boolean): void {
	writeFlag({
		version: CURRENT_VERSION,
		completedAt: new Date().toISOString(),
		skipped,
	});
	log.info(`onboarding marked complete (skipped=${skipped})`);
}

/** Test-only: nuke the flag so a test can simulate a fresh user. */
export function resetOnboardingForTests(): void {
	const p = getFlagPath();
	if (existsSync(p)) {
		unlinkSync(p);
	}
}
