/**
 * Bun pin test — the floor we pinned at 1.3.14, and the crash it fixes.
 *
 * The browser/computer prelude lazy-load path (package src/tools/browser/host-prelude.ts:11
 * and src/tools/computer.ts:200) does `require("./prelude-definition")` on a module with
 * `with { type: "text" }` imports. Under Bun 1.3.13 that require fails with
 * "Missing 'default' export in module '…/src/tools/browser/prelude.js'" — the verbatim
 * engine error the deck surfaces as POST /sessions → HTTP 500. Bun 1.3.14+ honors the
 * attribute and the require resolves.
 *
 * Two tests:
 *   1. The pin itself (packageManager + engines) — host-independent; fails loudly if the
 *      pin is dropped, on any machine.
 *   2. The actual require() — runs only when the host bun is >= 1.3.14 (CI runs 1.3.14;
 *      a host bun < 1.3.14 — e.g. the current 1.3.13 — skips it).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const pkg = JSON.parse(
	readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
);

describe("bun pin (>= 1.3.14)", () => {
	test("package.json pins bun@1.3.14 via packageManager + engines", () => {
		expect(pkg.packageManager).toBe("bun@1.3.14");
		expect(pkg.engines.bun).toBe(">=1.3.14");
	});

	const want = { major: 1, minor: 3, patch: 14 };
	const [hostMajor = 0, hostMinor = 0, hostPatch = 0] = Bun.version
		.split(".")
		.map((n) => Number.parseInt(n, 10));
	const hostOk =
		hostMajor > want.major ||
		(hostMajor === want.major && hostMinor > want.minor) ||
		(hostMajor === want.major && hostMinor === want.minor && hostPatch >= want.patch);

	test.skipIf(!hostOk)(
		"require() resolves the browser prelude under bun >= 1.3.14",
		() => {
			const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
			const preludeDef = join(
				repoRoot,
				"node_modules",
				"@oh-my-pi",
				"pi-coding-agent",
				"src",
				"tools",
				"browser",
				"prelude-definition.ts",
			);
			// host-prelude.ts:11 — the exact lazy-load the SDK hits on session creation
			const mod = require(preludeDef);
			expect(typeof mod.createBrowserPreludeDefinition).toBe("function");
			expect(typeof mod.browserDocumentation).toBe("function");
		},
	);
});
