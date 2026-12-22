import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { RoutinesView } from "./RoutinesView";

describe("RoutinesView smoke", () => {
	test("renders without throwing", () => {
		const html = renderToString(
			React.createElement(
				MemoryRouter,
				{ initialEntries: ["/routines"] },
				React.createElement(RoutinesView),
			),
		);
		expect(typeof html).toBe("string");
		expect(html.length).toBeGreaterThan(0);
	});
});
