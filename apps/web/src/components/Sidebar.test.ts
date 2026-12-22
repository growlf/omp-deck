import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { Sidebar, SessionRow } from "./Sidebar";
import { useStore } from "@/lib/store";

function row(props: Parameters<typeof SessionRow>[0]) {
	return renderToString(React.createElement(SessionRow, props));
}

describe("SessionRow", () => {
	test("external row shows READ-ONLY chip with tooltip", () => {
		const html = row({ title: "External Live", ext: true, onClick: () => {} });
		expect(html).toContain("READ-ONLY");
		expect(html).toContain('title="Owned by an external process — read-only"');
	});

	test("non-external row shows no READ-ONLY chip", () => {
		const html = row({ title: "Deck Live", onClick: () => {} });
		expect(html).not.toContain("READ-ONLY");
	});

	test("external row hides archive button", () => {
		const html = row({ title: "External Live", ext: true, meta: "2h ago", onArchive: () => {}, onClick: () => {} });
		expect(html).not.toContain("Archive session");
	});

	test("non-external row renders archive button", () => {
		const html = row({ title: "Persisted deckPerm", meta: "2h ago", onArchive: () => {}, onClick: () => {} });
		expect(html).toContain("Archive session");
	});

	test("live row with ext still hides archive button", () => {
		const html = row({ title: "Live ext", live: true, ext: true, meta: "now", onArchive: () => {}, onClick: () => {} });
		expect(html).not.toContain("Archive session");
	});
});

describe("Sidebar", () => {
	test("renders without throwing", () => {
		useStore.setState({ sessions: [], sessionsById: {}, workspaces: [], worktrees: [], worktreeRoot: null, activeId: null, sidebarOpen: true, inspectorOpen: false });
		const html = renderToString(
			React.createElement(MemoryRouter, { initialEntries: ["/"] }, React.createElement(Sidebar)),
		);
		expect(typeof html).toBe("string");
		expect(html.length).toBeGreaterThan(0);
	});
});
