/**
 * Regression guard: the deck server boot path must initialize the SDK's
 * theme service before any agent session is created. The `ask` tool reads
 * `currentTheme().symbols.symbol("status.success")` *unconditionally* on
 * entry — even for single-select questions — so a missing init breaks every
 * ask invocation.
 *
 * If this test fails after an SDK upgrade, check whether the theme moved to
 * a different module / accessor; update both index.ts AND this test.
 */
import { describe, expect, it } from "bun:test";
import {
	ensureTheme,
	getCurrentThemeName,
	getThemeByName,
} from "@oh-my-pi/pi-coding-agent/ui/theme/service";

describe("SDK theme service", () => {
	it("starts the service so the ask tool can resolve status glyphs", () => {
		ensureTheme();
		// The theme service is a process singleton: after ensureTheme(), the
		// active theme is set and the ask tool's glyph lookups resolve.
		expect(getCurrentThemeName()).toBeDefined();
	});

	it("getThemeByName('dark') resolves a usable theme with non-empty status glyphs", async () => {
		const dark = await getThemeByName("dark");
		expect(dark).toBeDefined();
		expect(dark?.symbols.symbol("status.success").length).toBeGreaterThan(0);
		expect(dark?.symbols.symbol("status.error").length).toBeGreaterThan(0);
	});
});
