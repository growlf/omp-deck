# Deployment

omp-deck ships with an **opt-in authentication gate**. Set `OMP_DECK_AUTH_PASSWORD` and the server serves a sign-in page on `/login`, a signed session cookie on success, and no session creation, command execution, uploads or static content behind the gate until the cookie is valid. Unset, the gate is off and the server serves everything — do not expose an unauthenticated instance beyond loopback without something else in front (Tailscale, an SSH tunnel, or a reverse proxy with its own auth). The default compose file binds loopback (`127.0.0.1`, host networking — no `ports:` section); to expose it beyond loopback you set `OMP_DECK_HOST` in `.env` **and** set `OMP_DECK_AUTH_PASSWORD` (or front it with an authenticating proxy). Either way, don't expose an unauthenticated instance beyond loopback.

## Patterns

- [Authentication (optional gate)](#authentication-optional-gate)
- [Bind choices](#bind-choices)
- [Tailscale-gated (recommended)](#tailscale-gated-recommended)
- [SSH tunnel](#ssh-tunnel)
- [Docker](#docker)
- [Hardening checklist](#hardening-checklist)

## Authentication (optional gate)

Set `OMP_DECK_AUTH_PASSWORD` in `.env` (compose-level) or in the container
environment. With it set:

- The sign-in page at `/login` is the only public path besides `/api/health`
  — a single shared password, one form, no accounts or usernames
  (single-user self-hosted app). `/api/health` is a minimal public probe
  (`ok`/`version`/`uptimeSecs`, no host paths or process identity) for the
  compose healthcheck.
- A successful login issues a signed session cookie
  (`omp-deck-session`, `Path=/`, `HttpOnly`, `SameSite=Strict`, `Max-Age=12h`,
  `Secure` when TLS is in play). The cookie carries only an expiry timestamp
  and an HMAC signature — never the password.
- Everything else — `/api/*`, `/ws`, `/uploads/*`, and the web static assets — requires a valid
  cookie. Unauthorized `/api/*` returns 401 JSON; `/uploads/*` 404s;
  `/ws` rejects the handshake; pages redirect to `/login`.
- Failed logins are rate-limited (5 failures in a 5-minute window → 5-minute
  lock) and logged to the audit log. The limiter is shared across all
  callers — a LAN neighbor who repeatedly fails login can lock out the
  legitimate user (it resets on restart anyway). The `/api/health` route is
  what the compose healthcheck probes — it stays public with a deliberately
  minimal payload.
- Login failures, lockouts, successes, command submissions, session
  create/resume and routine triggers are appended to
  `<dir of OMP_DECK_DB_PATH>/session-audit.log` (JSONL, `mode 0600`, 10 MiB
  retention — newest lines kept, trimmed on write (at most once per minute)).
  Never the password, the cookie, or raw tokens — only `action`, `path`, and
  a short `detail`. Note the audit log lives where the SQLite database does
  (`<dir of OMP_DECK_DB_PATH>`), not in `OMP_DECK_DATA_DIR` — they coincide
  in the compose setup, which points both at `/data/omp-deck`.
- The gate runs at the HTTP edge (the Bun server), so it covers the API and
  the WebSocket path — opening a session or firing a command from any client
  goes through it. The web half (Vite, port 5173) is a separate process, so
  its shell is still reachable on the network: the API behind it is the gate.
- Unset, the gate is off and the server serves everything on the bind
  address. The server logs a loud warning when it starts unauthenticated on
  a non-loopback bind — treat that warning as a stop sign.

```sh
# In .env (compose-level):
OMP_DECK_AUTH_PASSWORD=<pick-a-strong-password>
docker compose up -d --build
```

## Bind choices

| Bind | What it means | Security note |
|------|----------------|----------------|
| `127.0.0.1` (loopback) | The server is reachable only from the host itself. Tailscale/Serve or an SSH tunnel can still expose it to your tailnet. | **Safe default.** Nothing beyond loopback can reach the deck; no auth gate needed to hold it in place (it is still worth setting one). |
| LAN interface (e.g. `10.0.0.5`) | The deck is reachable on your private network only. | **Requires a gate or a fronting proxy.** Anyone on the LAN can attempt login; rate limiting and the audit log make that visible. Still prefer loopback + tailnet or a proxy if you don't want LAN exposure. |
| `0.0.0.0` (every interface) | The deck is reachable on every interface — LAN, Wi-Fi, WAN — if a public path exists. | **Only with a gate or a fronting proxy.** Without `OMP_DECK_AUTH_PASSWORD` (or an authenticating reverse proxy in front), a network neighbor can drive sessions and commands. The server logs a loud warning at boot in that state. |

The default compose file now binds `127.0.0.1` (loopback-only). To expose
beyond loopback, set `OMP_DECK_HOST` in `.env` **and** set
`OMP_DECK_AUTH_PASSWORD` (or front it with a proxy that enforces auth) — the
choice is explicit, never a silent default.

## Tailscale-gated (recommended)

Bind the deck to loopback. Tailscale Serve exposes it to your tailnet over
HTTPS with mTLS-style identity.

```sh
# The default compose file binds loopback-only — OMP_DECK_HOST=127.0.0.1
# (set OMP_DECK_HOST to a LAN interface only with OMP_DECK_AUTH_PASSWORD set,
# or with an authenticating proxy in front)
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
reach the deck. Combine with `OMP_DECK_AUTH_PASSWORD` **and** a reverse-proxy
auth layer (or a Tailscale identity check) if you want this to be safe to
share. Without both, anyone who can reach the URL can drive sessions and
commands.

## SSH tunnel

If you don't run Tailscale on the host:

```sh
# On the deck host:
# The default compose file binds loopback — OMP_DECK_HOST=127.0.0.1.
# Set OMP_DECK_HOST to a LAN interface only with OMP_DECK_AUTH_PASSWORD set
# (or with an authenticating proxy in front).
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

A `Dockerfile` and `docker-compose.yml` ship in the repo root. The image builds the server and web from source and runs both — the server on `8788` and the web UI (Vite) on `5173` (host networking — no `ports:` section; the default compose file binds `127.0.0.1`, override in `.env`).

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
  -e OMP_DECK_HOST=127.0.0.1 \
  -e OMP_DECK_PORT=8788 \
  -e OMP_DECK_AUTH_PASSWORD=<pick-a-strong-password> \
  -e OMP_DECK_WEB_PORT=5173 \
  -e ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY \
  omp-deck
```

Compose:

```sh
docker compose up -d --build
```

The compose file runs host networking (no `ports:` section) and bind-mounts `./kb`, `./data`, `./workspace`, `./skills`, `./agent/{agents,commands,sessions,blobs,skills}`, `./Projects` (read-write), `./Documents`/`./Downloads`/`./Pictures` (read-write) — never named volumes. Override the host paths via `.env` (gitignored; see `.env.example` — compose-level vars such as `OMP_DECK_KB_HOST` / `OMP_DECK_DATA` / `OMP_DECK_PROJECTS_BASE_DIR` / `OMP_DECK_WORKSPACE`). Sit Tailscale on top of the host port — same recipe as above.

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

- [ ] Set `OMP_DECK_AUTH_PASSWORD` (the built-in gate) or front with Tailscale
      Serve, an SSH tunnel, or a reverse proxy that enforces auth if you
      expose the deck beyond the host.
- [ ] The default compose file binds `127.0.0.1` — if you exposed the deck,
      confirm the intended interface with `ss -tlnp` or `netstat`.
- [ ] Provider API keys live in env vars (via shell profile or the deck's
      managed `.env`) — never committed in the repo or shipped in an image.
- [ ] The data dir (`OMP_DECK_DATA_DIR`) is user-only readable. `chmod 700` on
      Unix; Windows `%LOCALAPPDATA%` is per-user by default.
- [ ] The audit logs (`env-audit.log`, `session-audit.log`) are rotated or
      archived if the deck runs for a long time. The session audit log keeps
      newest lines under 10 MiB (`mode 0600`); the env audit log still grows
      unbounded — rotate it by hand or via a logrotate rule.
- [ ] If Telegram bridge is in use, `TELEGRAM_ALLOWED_USERS` is set. The
      bridge refuses to start without it.
- [ ] If exposing via Funnel, you accept that anyone with the URL can drive
      the chat. Add the built-in gate and a reverse-proxy auth layer for any
      shared deployment.

## Updating

The deck embeds the omp SDK as a workspace dep. To pull a newer SDK:

```sh
bun update @oh-my-pi/pi-coding-agent
bun run typecheck
docker compose up -d --build   # rebuild the image and restart the container
```

That re-runs the build and restarts the deck.
