import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { RoutinesView } from "./RoutinesView";

describe("RoutinesView smoke", () => {
	test("renders the loading state at default state", () => {
		const html = renderToString(
			React.createElement(
				MemoryRouter,
				{ initialEntries: ["/routines"] },
				React.createElement(RoutinesView),
			),
		);
		// Behavior-level: the default shell shows the loading state, not arbitrary content.
		expect(html).toContain("Loading...");
	});
});
