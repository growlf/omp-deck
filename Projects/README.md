# Projects — placeholder

This directory is the default host root for the Projects-tree bind mount
(`OMP_DECK_PROJECTS_BASE_DIR`, default `./Projects` → container `/home/bun/Projects`).
A fresh checkout ships this empty placeholder so the mount target exists.

Point the env var at your real project tree (e.g. `/home/netyeti/Projects`)
in `.env` rather than relying on the default, or copy/symlink your projects
here. The deck never writes files into this tree — it only browses it for
the /workspaces picker.
