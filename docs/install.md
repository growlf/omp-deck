# Installing omp-deck

omp-deck is the cockpit UI for [`oh-my-pi`](https://github.com/can1357/oh-my-pi)
(`omp`).

> **Fastest path:** clone from source and run the direct install —
>
> ```sh
> git clone https://github.com/growlf/omp-deck.git
> cd omp-deck
> bun install
> bash Start-OMP-Deck.sh
> ```
>
> Open <http://127.0.0.1:8788> — the deck serves the web UI and the API on
> port `8788` (default; `OMP_DECK_PORT` overrides; `OMP_DECK_HOST` overrides
> the binding address). In a fresh checkout the ssl dir is absent, so the
> deck serves plain HTTP — if you generate the certs under `apps/web/ssl/`,
> it serves HTTPS with the same self-signed-CA model the CLI uses. The deck
> is a Bun process on your machine (not a container) — state lives in
> `~/.omp-deck/` (override `OMP_DECK_DATA_DIR`), agent data in
> `~/.omp/agent/` (or `PI_CODING_AGENT_DIR`), KB in `~/kb`. The `omp` CLI is
> **not** required — the deck bundles the SDK in-process. See the
> [README quickstart](../README.md#quickstart).

> **LAN-bound gotcha:** the default bind is loopback (`OMP_DECK_HOST=127.0.0.1`). If you want the deck reachable beyond loopback (`OMP_DECK_HOST=0.0.0.0`, a LAN IP, Tailscale), set `OMP_DECK_AUTH_PASSWORD` (or front it with a proxy/tunnel) at the same time — otherwise the deck serves the full UI and API with no login gate (and logs a loud warning). The gate applies before anything serves: opening any route redirects to `/login`.

> **Not yet published:** `omp-deck` is not on npm (`npm view omp-deck` 404s) —
> `npm install -g omp-deck` does not work today. When it ships, the global
> path is the same runtime with no container: state in `~/.omp-deck/`
> (override `OMP_DECK_DATA_DIR`), agent data in `~/.omp/agent/`.

The paths below clone from source and run the **direct install** — the deck
runs as a bun process on this machine, reading and writing the same
`~/.omp/agent` + `~/kb` as the terminal CLI.

- [Path A — You already have omp installed and authenticated](#path-a--existing-omp-user)
- [Path B — Fresh install (no omp yet)](#path-b--fresh-install)
- [Verifying the install](#verifying-the-install)
- [Where state lives](#where-state-lives)
- [Uninstall / clean slate](#uninstall--clean-slate)

## Prerequisites

| Tool | Version | Why |
|---|---|---|
| [Bun](https://bun.sh) | ≥ 1.3.14 | Runtime for the deck server (`apps/server`) and the web bundler. |
| Git | any recent | To clone the repo. |
| A modern browser | Chrome / Edge / Firefox / Safari, recent | Renders the deck. WebSocket support is required. |

You do **not** need Node.js — Bun runs everything. Docker is not required
and is not used by the direct install; the optional container path is
documented in [the README](../README.md#from-source).

---

## Path A — Existing omp user

If `omp` already works in a terminal on this machine, your `~/.omp/agent`
directory is already authenticated and populated with sessions. The deck
will pick it up automatically — no re-auth needed.

```sh
git clone https://github.com/growlf/omp-deck.git
cd omp-deck
bun install
bash Start-OMP-Deck.sh          # detached — pidfile + log in the data dir
```

Open <http://127.0.0.1:8788> (plain HTTP until you generate ssl certs).
Pick a workspace, create a session, send a prompt.

That's it.

### Optional: foreground / custom data dir

`bash Start-OMP-Deck.sh foreground` runs the deck in the foreground (Ctrl+C
to stop). State lives in `~/.omp-deck/` by default — `deck.db`, `uploads/`,
the managed `.env`, the server log and pidfile — override with
`OMP_DECK_DATA_DIR`.
Agent data (sessions, auth, models, skills, plugins, marketplaces) lives in
`~/.omp/agent/` (override `PI_CODING_AGENT_DIR`) — the same store the CLI
uses. The KB lives in `~/kb` (override `OMP_DECK_KB_ROOT`). See
[configuration.md](./configuration.md) for the full list.

---

## Path B — Fresh install

You don't have omp on this machine. We'll install the agent globally, then
clone and run the deck.

### 1. Install Bun

Follow <https://bun.sh>. The one-liner is:

```sh
curl -fsSL https://bun.sh/install | bash      # macOS / Linux
powershell -c "irm bun.sh/install.ps1 | iex"  # Windows
```

Confirm with `bun --version`.

### 2. Install the omp CLI

```sh
bun add -g @oh-my-pi/pi-coding-agent
```

This installs the `omp` binary. omp-deck embeds the SDK in-process, so the
global CLI is optional for running the deck — but installing it gives you
the terminal experience too, and the auth flow is friendlier from a TTY.

### 3. Authenticate

Run `omp` once in any terminal. The first launch prompts you to pick a
provider:

- **Subscription / OAuth** (Claude / GPT) — opens a browser tab.
- **API key** — paste it directly.

The credentials are written to `~/.omp/agent/auth.db`. The deck reads from the
same file.

If you'd rather skip the CLI and configure keys via the deck itself, you can
proceed to step 4 — then go to Settings → Env in the deck UI and paste your
provider API key(s) there. The deck will write them to its managed `.env`
(inside the data dir).

### 4. Clone and run the deck

```sh
git clone https://github.com/growlf/omp-deck.git
cd omp-deck
bun install
bash Start-OMP-Deck.sh          # detached
```

Open <http://127.0.0.1:8788>.

You'll see a single "Welcome to omp-deck" task in the kanban. Read it; it
covers the next 10 minutes of orientation.

---

## Verifying the install

A quick smoke list after either path:

1. **Health endpoint**: `curl http://127.0.0.1:8788/api/health` returns
   `{"ok":true,...}` (plain HTTP — until you generate ssl certs, in which
   case it is `curl -k https://127.0.0.1:8788/api/health`).
2. **Web**: opening <http://127.0.0.1:8788> shows the chat view (or the
   kanban — with the default loopback bind and no auth gate, any route works;
   if you set `OMP_DECK_AUTH_PASSWORD`, expect a `/login` redirect first).
3. **First session**: click "+ new session" in the sidebar, send any prompt.
   You should see streaming text within a couple of seconds.
4. **Settings**: navigate to `/settings`. The Env section lists
   `OMP_DECK_HOST`, `OMP_DECK_PORT`, `OMP_MODEL`, provider keys (masked), etc.

If any of those fail, see [troubleshooting](#troubleshooting) below.

---

## Where state lives

- **omp session/auth data**: the SDK's agent dir — `~/.omp/agent/` (prod and
  dev alike), or `PI_CODING_AGENT_DIR`. The whole `~/.omp/agent/`
  (agent.db + WAL/SHM, sessions, blobs, models.yml, config.yml, skills,
  plugins) is live and persistent — restarting the deck does not lose auth.
- **Knowledge base**: `~/kb/` (override `OMP_DECK_KB_ROOT`). The `/kb` view
  and the agent read the same markdown.
- **Deck kanban + routines + inbox**: `<dataDir>/deck.db` — `<dataDir>` is
  `~/.omp-deck` (override `OMP_DECK_DATA_DIR`).
- **Deck-managed env file + audit log**: `<dataDir>/.env` and
  `<dataDir>/env-audit.log` — the managed `.env` is read at boot and holds the
  provider/telegram keys you set in Settings → Env (never logged in clear text).
- **Telegram bridge mapping DB**: `<dataDir>/telegram-bridge.db` (only created
  when the bridge runs).
- **Marketplace state**: `~/.omp/plugins/installed_plugins.json` and
  `~/.omp/plugins/marketplaces.json` (managed by the SDK).

---

## Uninstall / clean slate

To wipe deck state while preserving omp's own data:

```sh
bash Start-OMP-Deck.sh stop          # or Ctrl+C in a foreground run
rm -rf ~/.omp-deck/                  # deck kanban + managed env + log — or $OMP_DECK_DATA_DIR
```

Note that the managed `.env` and the audit log live in the same data dir —
removing it deletes them along with the database.

To also drop omp:

```sh
bun pm ls -g | grep oh-my-pi
bun remove -g @oh-my-pi/pi-coding-agent
rm -rf ~/.omp/                              # sessions + auth
```

---

## Troubleshooting

**`bun install` fails on a network error.** Retry usually succeeds; bun caches
packages in `~/.bun` (override `BUN_INSTALL_CACHE_DIR` / `HTTPS_PROXY` for
corporate networks).

**Port 8788 is already in use.** Set `OMP_DECK_PORT` to a free port (default
8788) in your environment (and restart the deck). The health check and the
web page both follow `OMP_DECK_PORT`.

**No models appear in the model picker.** Open Settings → Env and confirm
at least one of `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / etc. is set. If you
authenticated via `omp` CLI, the provider entries surface via the SDK's auth
store rather than env vars — switching to the deck-managed env doesn't break
that.

**Marketplace is empty.** Click "Add" on the suggested
`anthropics/claude-plugins-official` card. The deck shells out to git under
the hood, so git must be installed.

**The kanban is empty and there's no welcome task.** That means `tasks` had
rows once — the welcome seed only fires against a truly empty table. Run
`/task add <title>` in chat, or click + on the Backlog column.
