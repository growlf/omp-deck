# Manual acceptance checks (human)

Subagents cannot judge these; the human runs them after W8 (`bun run dev`).

1. Three sections render; Default has no Remove button.
2. Browse tab: navigate into a folder → Add → it appears under Pinned.
3. Type-path tab: enter a path → Validate → Add → it appears under Pinned.
4. Pin a Recent workspace → it moves to Pinned; reload → still pinned.
5. Unpin a pinned workspace that has sessions → it returns to Recent.
6. Adding the same path twice (with and without a trailing slash) → one entry.
7. A path containing a comma is rejected.
8. Create a folder in Browse; creating the same name again shows the 409 error inline.
9. Launch the deck with `OMP_DECK_WORKSPACES` set in the shell → the banner appears and the action buttons are disabled.
10. Set default → the badge moves; the old default is pinned per the spec (only if it was explicitly set).
11. Rename persists across reload; an empty label restores the derived name.
12. The session picker reflects changes (or, per W0 item d, only new sessions do; the UI copy must match).
13. Typecheck passes for all workspace packages with no new diagnostics versus the baseline.
