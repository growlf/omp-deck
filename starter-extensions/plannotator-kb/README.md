# plannotator-kb

Surfaces the ~/kb knowledge base as a reviewable/capturable surface via
Plannotator's documented shared event API (`plannotator:request`).

omp-deck keeps owning the KB graph UI as-is. This extension adds a flow on
top: open a KB article in Plannotator for annotation, and on the human's
decision, write the feedback into the KB as a new capture article.

## Usage

```
/kb-review <path>
```

`<path>` is resolved against `$OMP_DECK_KB_ROOT` (default `~/kb`). Must be a
`.md` file. On the human's decision in the browser review, the feedback is
written to the capture dir (see below) with frontmatter and a source link.

## Capture target

- Env `OMP_KB_CAPTURE_DIR` (default `~/kb/thoughts/thoughts/`)
- File: `<timestamp>-<stem>-capture.md` with `type: capture` frontmatter,
  `[[wiki-link]]` to the source, and the feedback verbatim.

## Environment

- `OMP_DECK_KB_ROOT` — KB root (default `~/kb`)
- `OMP_KB_CAPTURE_DIR` — capture dir (default `<kb>/thoughts/thoughts/`)

## Design notes

- Uses the shared `plannotator:request` ABI with the `annotate` action and
  `gate: true`. No Plannotator internals are imported.
- The capture writes only after the human decision — the review is the gate.
- The extension never writes to the source article.

## Install

This extension is installed by omp-deck's StarterExtensionsInstaller into
`~/.omp/agent/extensions/plannotator-kb/` on server boot (idempotent; never
overwrites a user-edited copy). Disable with
`OMP_DECK_INSTALL_STARTER_EXTENSIONS=0`.
