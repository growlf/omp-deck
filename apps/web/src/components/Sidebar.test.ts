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

	test("external row renders a watch button", () => {
		const html = row({ title: "Ext", ext: true, meta: "2h ago", onWatch: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('aria-label="Watch session"');
	});

	test("external row does NOT render a take-over button", () => {
		const html = row({ title: "Ext", ext: true, meta: "2h ago", onWatch: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).not.toContain('aria-label="Take over session"');
	});

	test("non-external row renders a take-over button", () => {
		const html = row({ title: "Deck", meta: "2h ago", onTakeOver: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('aria-label="Take over session"');
	});

	test("non-external row does NOT render a watch button", () => {
		const html = row({ title: "Deck", meta: "2h ago", onTakeOver: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).not.toContain('aria-label="Watch session"');
	});

	test("take-over button renders disabled when takeOverDisabled", () => {
		const html = row({ title: "Deck", meta: "2h ago", onTakeOver: () => {}, takeOverDisabled: true, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('aria-disabled="true"');
		const free = row({ title: "Deck", meta: "2h ago", onTakeOver: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(free).not.toContain('aria-disabled="true"');
	});

	test("external row with no onWatch renders no watch button", () => {
		const html = row({ title: "Ext", ext: true, meta: "2h ago", onClick: () => {} });
		expect(html).not.toContain('aria-label="Watch session"');
	});

	test("row renders take-over button with empty meta", () => {
		const html = row({ title: "Deck", onTakeOver: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('aria-label="Take over session"');
	});

	test("non-external row renders archive span and take-over button together in one row", () => {
		const html = row({ title: "Deck", meta: "2h ago", onArchive: () => {}, onTakeOver: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('aria-label="Take over session"');
		expect(html).toContain('aria-label="Archive session"');
	});

	test("external row shows READ-ONLY badge and watch button together", () => {
		const html = row({ title: "Ext", ext: true, meta: "2h ago", onWatch: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain("READ-ONLY");
		expect(html).toContain('aria-label="Watch session"');
	});

	test("external row renders the row as a button element", () => {
		const html = row({ title: "Ext", ext: true, meta: "2h ago", onWatch: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('class="group block w-full');
	});

	test("non-external row renders the row as a button element", () => {
		const html = row({ title: "Deck", meta: "2h ago", onTakeOver: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('class="group block w-full');
	});

	test("external watch button renders enabled (no disabled state)", () => {
		const html = row({ title: "Ext", ext: true, meta: "2h ago", onWatch: () => {}, onClick: () => {} } as Parameters<typeof SessionRow>[0]);
		expect(html).toContain('aria-label="Watch session"');
		expect(html).not.toContain('aria-disabled="true"');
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
