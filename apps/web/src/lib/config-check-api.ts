import type { ConfigCheckResult } from "@omp-deck/protocol";

const BASE = "/api/config-check";

/**
 * Advisory configuration check — read-only GET. The screen never writes state;
 * the server validates the existing settings and returns a ConfigCheckResult.
 */
export const configCheckApi = {
	check(): Promise<ConfigCheckResult> {
		return (async () => {
			const res = await fetch(BASE);
			if (!res.ok) {
				const body = await res.text().catch(() => "");
				throw new Error(body || `HTTP ${res.status} /check`);
			}
			return (await res.json()) as ConfigCheckResult;
		})();
	},
};
