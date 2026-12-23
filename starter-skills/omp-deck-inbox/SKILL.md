---
name: omp-deck-inbox
description: "Record an idea, note, or capture in the prod omp-deck inbox — the only path is HTTP against the gated prod service (no inbox CLI/MCP tool exists). Use when the user asks to \"record this in the inbox\", \"log an idea in the deck\", \"add a note to the cockpit\", or mentions the omp-deck inbox."
tags: [omp-deck, inbox, capture, workflow]
---

# omp-deck Inbox

The prod omp-deck (https `192.168.42.104:8788` as of 2026-12-22 — direct install bound to the LAN IP, NOT loopback; HTTPS self-signed; session-gated) has **no CLI or MCP tool for the inbox**. The only path is the HTTP API the UI (`InboxView.tsx`) uses: log in, capture the session cookie, then `POST`/`GET`/`DELETE` inbox items. The dev stack on `:8789` is unauthenticated but read-only/disposable — use the prod port for real captures.

## Preconditions

- Password: `OMP_DECK_AUTH_PASSWORD` from `~/.omp-deck/.env` (the direct-install managed data dir; never echo it), or the value the user pastes in chat. The launching shell's exported variable is the source of truth — the managed `.env` is loaded by the server **only as a fallback** (`loadManagedEnvIntoProcess()` fills only absent vars), so a `.env` value that 401s usually means the launcher shell exported a different variable at process-creation time. Ask the user rather than guessing. (`127.0.0.1:8787` on this machine is **billion-context**, NOT the deck — do not confuse the two.)
- HTTPS self-signed: every call uses `curl -sk`. Plain HTTP to the prod port is rejected (connection closed).
- Cookie: `omp-deck-session`; 12h TTL; `Path=/`; `HttpOnly`; `Secure` under TLS.

## Procedure — capture an item

1. Resolve the password (env var, else `.env`) — never print it.
2. Log in. Note the form field is `password`, content-type is `application/x-www-form-urlencoded`:
   ```bash
   curl -sk -o /dev/null -D /tmp/_hdr -X POST https://192.168.42.104:8788/login \
     -H 'content-type: application/x-www-form-urlencoded' \
     --data-urlencode "password=<value>"
   ```
   Expect `HTTP 303` + `set-cookie: omp-deck-session=<token>; ...`. Extract the cookie into a temp file so the token stays out of `ps`:
   ```bash
   grep -i '^set-cookie:' /tmp/_hdr | cut -d';' -f1 | tr -d '\r' > /tmp/_cookie
   ```
3. POST the item (JSON body, `kind` ∈ email|ticket|idea|decision|investigation|capture):
   ```bash
   curl -sk -o /tmp/_out -H 'content-type: application/json' -b /tmp/_cookie \
     -X POST --data-binary @/tmp/_payload.json \
     https://192.168.42.104:8788/api/inbox
   ```
   Body: `{"kind":"idea","title":"...","body":"...","source":"..."}`. Expect `HTTP 201` + `{id, kind, title, body, source, createdAt}`.
4. Read/list: `GET /api/inbox?kind=idea&includeProcessed=1`, `GET /api/inbox/<id>`; `DELETE /api/inbox/<id>` removes one.
5. Summarize for the user (id + kind + title). Delete all temp files.

## The trap (verified the hard way — do not relearn)

- `--data-urlencode "password=@<file>"` does **not** read the file; the request sends the literal `@<file>` token and the login 401s. Pass the password inline with `--data-urlencode "password=<value>"`.
- If you extract the password into a temp file, `awk '{print $2}'` appends a newline — check bytes (`wc -c`) before assuming the value.
- Do not expect a cookie from plain HTTP against the prod port, and do not store cookies beyond the session.
- `--data-raw -` and `--data-urlencode` variants with stdin/`@file` did not deliver the body either; **inline `--data-urlencode` is the only verified-good shape**.

## Script

`scripts/add-item.sh` wraps steps 1–3: resolves the password, logs in, POSTs, prints the item id. See its `--help` for usage; `--dry-run` prints the login/request without sending anything.

## Notes

- Item `source` is free-form text — put the session or context (e.g. `agent session 2026-12-11`).
- The UI at `/inbox` uses the same API; promote-to-task exists only in the UI (`POST /api/inbox/<id>/promote`) — there is no CLI surface for it.
