import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { TasksView } from "./TasksView";

describe("TasksView smoke", () => {
	test("renders without throwing", () => {
		const html = renderToString(
			React.createElement(
				MemoryRouter,
				{ initialEntries: ["/tasks"] },
				React.createElement(TasksView),
			),
		);
		expect(typeof html).toBe("string");
		expect(html.length).toBeGreaterThan(0);
	});
});
