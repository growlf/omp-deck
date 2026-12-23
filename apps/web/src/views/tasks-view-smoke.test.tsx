import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { TasksView } from "./TasksView";

describe("TasksView smoke", () => {
	test("renders the loading state at default state", () => {
		const html = renderToString(
			React.createElement(
				MemoryRouter,
				{ initialEntries: ["/tasks"] },
				React.createElement(TasksView),
			),
		);
		// Behavior-level: the default shell shows the loading state, not arbitrary content.
		expect(html).toContain("Loading…");
	});
});
