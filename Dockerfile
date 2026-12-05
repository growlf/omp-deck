# syntax=docker/dockerfile:1.7
#
# omp-deck — single-image build.
#
# Vite serves the web UI at runtime (no web build step is baked into the
# image); the Bun server runs alongside it and bridges into the embedded
# @oh-my-pi/pi-coding-agent SDK.
#
# Build:
#   docker build -t omp-deck .
#
# Run (loopback, expose via Tailscale / SSH tunnel on host):
#   docker run --rm -p 127.0.0.1:8788:8788 -p 127.0.0.1:5173:5173 \
#     -v /path/to/kb:/home/bun/kb \
#     -v /path/to/data:/data/omp-deck \
#     -v /path/to/workspace:/workspace \
#     omp-deck

# `oven/bun:<ver>` is the Debian-slim variant (glibc). We avoid `-alpine`
# because `@oh-my-pi/pi-natives` ships prebuilt `.node` binaries linked
# against glibc's `ld-linux-x86-64.so.2`; Alpine's musl libc would fail
# to load them at runtime (no `linux-x64-musl` variant exists).
FROM oven/bun:1.3.14
WORKDIR /app

# Workspace manifests first for cache-friendly install. All five must be
# present so bun's frozen-lockfile resolver sees the same workspace graph
# the lockfile was generated against — including the telegram bridge,
# whose runtime is opt-in but whose manifest is part of the lockfile.
COPY --chown=1000:1000 package.json bun.lock* tsconfig.base.json ./
COPY --chown=1000:1000 packages/protocol/package.json packages/protocol/
COPY --chown=1000:1000 apps/server/package.json apps/server/
COPY --chown=1000:1000 apps/web/package.json apps/web/
COPY --chown=1000:1000 apps/bridges/telegram/package.json apps/bridges/telegram/
# Full deps (NOT --production): devDependencies (vite) are needed at runtime.
RUN bun install --frozen-lockfile && chown -R 1000:1000 /app

# Sources for runtime (Bun executes TS natively — no transpile step).
COPY --chown=1000:1000 packages/protocol packages/protocol
COPY --chown=1000:1000 apps/server apps/server
COPY --chown=1000:1000 apps/web apps/web

# OMP_DECK_WEB_DIST stays empty — the server serves no prebuilt bundle;
# Vite owns the web half on OMP_DECK_WEB_PORT.
# OMP_DECK_HOST is intentionally 0.0.0.0 inside the container: the published
# port (-p 127.0.0.1:8788:8788) is what keeps the host-side exposure loopback-
# only. The compose default (127.0.0.1) enforces the same posture for the
# host-networking path; this image must not bind loopback inside the container
# or the published port becomes unreachable. Set OMP_DECK_AUTH_PASSWORD (or a
# proxy) to expose beyond loopback.
ENV OMP_DECK_WEB_DIST="" \
    OMP_DECK_HOST=0.0.0.0 \
    OMP_DECK_PORT=8788 \
    OMP_DECK_WEB_PORT=5173 \
    OMP_DECK_KB_ROOT=/home/bun/kb \
    NODE_ENV=production

# Upgrade note (existing boxes): the image now runs as uid 1000 (non-root).
# A pre-existing volume/bind-mount created under the previous rootless image
# may be owned by root and will fail with EACCES. Re-initialize it once
# before the first start of this image, e.g.:
#   docker run --rm -v <volume>:/d alpine chown -R 1000:1000 /d
# (repeat for the host-mounted OMP_DECK_DATA dir; match
# the uid your host user runs with or map it with a bind-mount owner override).
# Python toolchain for host-project scripts that run in this container
# (e.g. ~/Documents/Thoughts/thoughts.py). Kept thin on purpose: stdlib-only,
# no third-party packages baked into the image — venvs live under the
# bind-mounted documents tree, not in the image. aspell + its en_US dictionary
# back the pre-save spellcheck pass (subprocess: `aspell pipe --lang=en_US`).
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv aspell aspell-en git \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data/omp-deck \
    && chown -R 1000:1000 /data/omp-deck \
    && mkdir -p /home/bun/.omp/agent \
    && chown -R 1000:1000 /home/bun/.omp
# The marketplace registry on the host carries ABSOLUTE paths in its
# catalogPath/installPath fields and the SDK reads them verbatim. Bind the
# plugins dir at the SDK-resolved path (/home/bun/.omp/plugins — compose) and
# make the host absolute path resolve inside the container via this symlink,
# so the catalog loads. HOST_HOME becomes a build arg (baked into the
# image layer — rebuild if the host path changes); the default matches the
# container's own home for a uid-1000 image.
ARG HOST_HOME=/home/bun
RUN mkdir -p "${HOST_HOME}/.omp" \
    && ln -s /home/bun/.omp/plugins "${HOST_HOME}/.omp/plugins"
USER 1000:1000

WORKDIR /app
EXPOSE 8788 5173
CMD ["bun", "run", "serve"]
