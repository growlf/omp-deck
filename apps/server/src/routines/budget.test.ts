/**
 * Regression tests for the budget enforcer's cost estimate. Pins the
 * local-runtime provider-prefix rule and the default (sonnet-tier)
 * fallback for anything else.
 */

import { describe, expect, test } from "bun:test";

import { accumulate, checkBudget, costMicros, newBudgetState } from "./budget.ts";

// Representative tokens: $0.03 in + $0.075 out = $0.105 → 105,000 micros.
const TOKENS_IN = 10_000;
const TOKENS_OUT = 5_000;

describe("costMicros — local runtimes (prefix rule)", () => {
	test("ollama/, lmstudio/, vllm/ and llama.cpp/ prefixed ids return 0", () => {
		const localIds = [
			"ollama/test-model",
			"lmstudio/test-model",
			"vllm/test-model",
			"llama.cpp/test-model",
			"ollama/test-model:high", // thinking-suffix variant
			"ollama:test-model",
			"lmstudio:test-model",
			"vllm:test-model",
			"llama.cpp:test-model",
		];
		for (const model of localIds) {
			expect(costMicros(model, TOKENS_IN, TOKENS_OUT)).toBe(0);
		}
	});
});

describe("costMicros — priced and default tiers", () => {
	test("claude-sonnet-4-6 returns a non-zero expected value", () => {
		// 10k in × $3.0/M + 5k out × $15.0/M = $0.105 → 105,000 micros
		expect(costMicros("claude-sonnet-4-6", TOKENS_IN, TOKENS_OUT)).toBe(105_000);
	});

	test("unknown bare id falls through to the sonnet-tier default", () => {
		expect(costMicros("some-unknown-bare-model", TOKENS_IN, TOKENS_OUT)).toBe(105_000);
	});
});

describe("budget helpers", () => {
	test("exported helpers match the module contract", () => {
		expect(typeof costMicros).toBe("function");

		const state = newBudgetState(() => 42);
		expect(state).toMatchObject({
			startedAtMs: 42,
			totalTokensIn: 0,
			totalTokensOut: 0,
			totalCostMicros: 0,
			stepsExecuted: 0,
		});

		accumulate(state, {
			status: "success",
			stdoutExcerpt: "",
			stderrExcerpt: "",
			durationMs: 0,
			llmTokensIn: 1_000,
			llmTokensOut: 500,
			llmCostMicros: 12_345,
		});
		expect(state.stepsExecuted).toBe(1);
		expect(state.totalTokensIn).toBe(1_000);
		expect(state.totalTokensOut).toBe(500);
		expect(state.totalCostMicros).toBe(12_345);

		expect(checkBudget(state, undefined, () => 0)).toBe(undefined);
	});
});
