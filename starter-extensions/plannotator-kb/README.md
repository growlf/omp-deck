# plannotator-kb

Surfaces the ~/kb knowledge base as a reviewable/capturable surface via
Plannotator's documented shared event API (`plannotator:request`).

**Not yet wired / not verified in this repo.** The `plannotator:request` ABI
(action `annotate`, payload `{ filePath, gate: true }`, response
`{ status: "handled", result: { feedback, approved?, exit? } }`) is documented
only in Plannotator's own installed README
(`~/.pi/agent/npm/node_modules/@plannotator/pi-extension/README.md`) and its
`plannotator-events.ts` — it is NOT documented or verified anywhere in this
repo. No end-to-end run of this extension is claimed in this repo. Treat the
ABI as a best-effort contract, guarded at runtime (see the runtime type
guard in `index.ts`, which fails closed).

omp-deck keeps owning the KB graph UI as-is. This extension adds a flow on
top: open a KB article in Plannotator for annotation, and on the human's
decision, write the feedback into the capture dir as a new capture article.

## Usage

```
/kb-search <query> [limit]   # search the KB (stem/title/tag/body), show results in chat
/kb-list [subpath]           # list a KB directory (root by default)
/kb-review <path>            # open a KB article in Plannotator for annotation
```

`/kb-search` and `/kb-list` call the deck's own REST API
(`GET /api/kb/search?q=…&limit=…` and `GET /api/kb/tree?path=…`) — omp-deck's
`KbService` remains the single source of truth for the KB index; this
extension adds a chat surface on top.

Environment:

- `OMP_DECK_API_BASE` — deck API base (default `http://127.0.0.1:8788/api`; override with `OMP_DECK_PORT` if the deck runs elsewhere)
- `OMP_DECK_AGENT_TOKEN` — internal agent token sent as `X-Agent-Internal-Auth`
  (auto-set by the deck when auth is enabled; a no-op when the gate is off)
- `OMP_DECK_PORT` — loopback port used in the default API base (default `8788`)

Results are sent as `display: true` custom messages (`customType: "kb-search"` /
`"kb-list"`) so the TUI renders them inline.

### `/kb-review`

`<path>` is resolved against `$OMP_DECK_KB_ROOT` (default `~/kb`, resolved
with trim+resolve) and must be a `.md` file inside the root. The path is
enforced for containment — paths outside the root are rejected. On the human's
decision in the browser review, the feedback is written to the capture dir
(see below) with frontmatter and a source link.

## Capture target

- Env `OMP_KB_CAPTURE_DIR` (default `<kb>/captures/` — a non-ephemeral
  location inside the KB root). Must be inside the KB root; a value pointing
  outside the root is rejected at capture time.
- File: `<timestamp>-<stem>-capture.md` with `type: knowledge` frontmatter,
  `[[wiki-link]]` to the source, `captured-from:` link, tags
  `[capture, src-<stem>]`, and the feedback verbatim.

## Environment

- `OMP_DECK_KB_ROOT` — KB root (default `~/kb`)
- `OMP_KB_CAPTURE_DIR` — capture dir (default `<kb>/captures/`). Must stay
  inside the KB root.
- `OMP_DECK_API_BASE` / `OMP_DECK_PORT` / `OMP_DECK_AGENT_TOKEN` — see Usage above.

## Design notes

- Uses the shared `plannotator:request` ABI with the `annotate` action and
  `gate: true`. No Plannotator internals are imported.
- The capture writes only after the human decision — the review is the gate.
- The extension never writes to the source article.
- Approved semantics are strict: the response must carry an explicit boolean
  `approved`. A missing or non-boolean `approved` is treated as failure
  (never as approved). The runtime type guard rejects the whole response
  otherwise, so no capture is written on malformed input.
- The captured file records the source article, the review outcome and the
  human's feedback verbatim.
- The response `exit` field ("reviewer closed the session without providing
  feedback") is intentionally not read: feedback is what the capture records,
  and the gate semantics already require an explicit `approved` boolean. A
  closed review with no explicit `approved` is rejected by the guard rather
  than silently recorded as approved.

## Install

This extension is installed by omp-deck's StarterExtensionsInstaller into
`~/.omp/agent/extensions/plannotator-kb/` on server boot (idempotent; never
overwrites a user-edited copy). Disable with
`OMP_DECK_INSTALL_STARTER_EXTENSIONS=0`.
