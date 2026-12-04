# Deployment

omp-deck ships **without an authentication layer**. Prod binds the host's every interface by default (`OMP_DECK_HOST=0.0.0.0`, host networking — no `ports:` section). It is designed to be gated by something else — Tailscale, an SSH tunnel, or a reverse proxy with its own auth. Do not expose it on a public interface without one of these.

## Patterns

- [Tailscale-gated (recommended)](#tailscale-gated-recommended)
- [SSH tunnel](#ssh-tunnel)
- [Docker](#docker)
- [Hardening checklist](#hardening-checklist)

## Tailscale-gated (recommended)

Bind the deck to loopback. Tailscale Serve exposes it to your tailnet over
HTTPS with mTLS-style identity.

```sh
# Run the deck loopback-only — set OMP_DECK_HOST=127.0.0.1 in .env
# (the default compose file binds 0.0.0.0, every interface)
docker compose up -d --build

# Then on the same host:
tailscale serve --bg --https=443 http://127.0.0.1:8788

# Open from any tailnet device — including your phone:
open https://<hostname>.<tailnet>.ts.net
```

Tailscale handles the TLS termination + identity check. Only devices on your
tailnet can reach the deck.

**Sharing externally** — use Tailscale Funnel:

```sh
tailscale funnel --bg --https=443 http://127.0.0.1:8788
```

Funnel exposes the URL to the public internet. Anyone with the link can
reach the deck. Combine with bearer-token auth at the reverse proxy layer if
you want this to be safe to share.

## SSH tunnel

If you don't run Tailscale on the host:

```sh
# On the deck host:
# (prod default sets OMP_DECK_HOST=0.0.0.0 inside the container — the server binds
#  the host interfaces directly; set OMP_DECK_HOST=127.0.0.1 in .env for loopback-only)
docker compose up -d --build

# On your local box:
ssh -L 8788:127.0.0.1:8788 user@deck-host
# Then open http://localhost:8788 in your laptop browser
```

Stick it in `~/.ssh/config` for a persistent tunnel:

```
Host deck-host
  HostName <ip-or-hostname>
  User <user>
  LocalForward 8788 127.0.0.1:8788
```

## Docker

A `Dockerfile` and `docker-compose.yml` ship in the repo root. The image builds the server and web from source and runs both — the server on `8788` and the web UI (Vite) on `5173` (host networking — no `ports:` section; prod binds `0.0.0.0`).

```sh
docker build -t omp-deck .
docker run -d --name omp-deck \
  --network host \
  -v ./kb:/home/bun/kb \
  -v ./data:/data/omp-deck \
  -v ./skills:/home/bun/.omp/agent/skills \
  -v ./agent/agents:/home/bun/.omp/agent/agents \
  -v ./agent/commands:/home/bun/.omp/agent/commands \
  -v ./agent/sessions:/home/bun/.omp/agent/sessions \
  -v ./agent/blobs:/home/bun/.omp/agent/blobs \
  -v ./agent/agent.db:/home/bun/.omp/agent/agent.db \
  -v ./agent/agent.db-shm:/home/bun/.omp/agent/agent.db-shm \
  -v ./agent/agent.db-wal:/home/bun/.omp/agent/agent.db-wal \
  -v ./agent/models.yml:/home/bun/.omp/agent/models.yml:ro \
  -v ./agent/config.yml:/home/bun/.omp/agent/config.yml:ro \
  -v ./workspace:/workspace \
  -v ./Projects:/home/bun/Projects:ro \
  -e OMP_DECK_HOST=0.0.0.0 \
  -e OMP_DECK_PORT=8788 \
  -e OMP_DECK_WEB_PORT=5173 \
  -e ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY \
  omp-deck
```

Compose:

```sh
docker compose up -d --build
```

The compose file runs host networking (no `ports:` section) and bind-mounts `./kb`, `./data`, `./workspace`, `./skills`, `./agent/{agents,commands,sessions,blobs,skills}`, `./Projects` (read-only), `./Documents`/`./Downloads`/`./Pictures` (read-only) — never named volumes. Override the host paths via `.env` (gitignored; see `.env.example` — compose-level vars such as `OMP_DECK_KB_HOST` / `OMP_DECK_DATA` / `OMP_DECK_PROJECTS_BASE_DIR` / `OMP_DECK_WORKSPACE`). Sit Tailscale on top of the host port — same recipe as above.

**Auth state**: the host-side bind-mounts under `./agent/` (`agents`, `commands`, `sessions`, `blobs`, `skills`) carry the deck's managed dirs only. The SDK resolves its own dir (`~/.omp/agent` in the container, or `PI_CODING_AGENT_DIR`) and that path is **persistent via the piecewise bind-mounts** (`sessions` + `blobs` + `agent.db` + WAL/shm) — restarting the container does NOT re-prompt for auth. The deck re-reads those mounts live in prod.

## Production knobs worth setting

```sh
OMP_DECK_DB_PATH=/var/lib/omp-deck/deck.db    # outside the container fs
OMP_DECK_DATA_DIR=/var/lib/omp-deck           # managed .env + audit + bridge db
OMP_DECK_DEFAULT_CWD=/workspace               # mount your code here
LOG_LEVEL=warn                                # quieter in steady state
```

## Hardening checklist

Before exposing the deck on a network anyone else can reach:

- [ ] Prod sets `OMP_DECK_HOST=127.0.0.1` (or fronts with Tailscale/SSH tunnel) — the default compose binds `0.0.0.0`. Confirm with `ss -tlnp` or `netstat`.
- [ ] Front it with Tailscale Serve, an SSH tunnel, or a reverse proxy that
      enforces auth if you expose it beyond the host.
- [ ] Provider API keys live in env vars (via shell profile or the deck's
      managed `.env`) — never committed in the repo or shipped in an image.
- [ ] The data dir (`OMP_DECK_DATA_DIR`) is user-only readable. `chmod 700` on
      Unix; Windows `%LOCALAPPDATA%` is per-user by default.
- [ ] The audit log (`env-audit.log`) is rotated or archived if the deck runs
      for a long time. Today it grows unbounded.
- [ ] If Telegram bridge is in use, `TELEGRAM_ALLOWED_USERS` is set. The
      bridge refuses to start without it.
- [ ] If exposing via Funnel, you accept that anyone with the URL can drive
      the chat. Add a reverse-proxy auth layer for any shared deployment.

## Updating

The deck embeds the omp SDK as a workspace dep. To pull a newer SDK:

```sh
bun update @oh-my-pi/pi-coding-agent
bun run typecheck
docker compose up -d --build   # rebuild the image and restart the container
```

That re-runs the build and restarts the deck.
