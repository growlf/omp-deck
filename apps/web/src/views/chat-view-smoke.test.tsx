import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ChatView } from "./ChatView";

describe("ChatView smoke", () => {
	test("renders the session picker and the composer at default state", () => {
		const html = renderToString(
			React.createElement(
				MemoryRouter,
				{ initialEntries: ["/"] },
				React.createElement(ChatView),
			),
		);
		// Behavior-level: the default shell shows the empty session picker
		// (start-a-session state) and the composer textarea, not arbitrary content.
		expect(html).toContain("Start a session");
		expect(html).toContain("<textarea");
	});
});
