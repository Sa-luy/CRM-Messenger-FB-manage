# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Facebook fanpage inbox: receives Messenger messages and page comments via webhooks, routes conversations to online sales staff, lets them chat (full media), and extracts sales leads (phone + address + need) to push to an internal CRM API. UI text and specs are in Vietnamese.

Monorepo, no workspaces tool — each app has its own `node_modules`:
- `apps/server` — NestJS 11 + TypeORM (SQLite locally, Postgres in production) + Socket.IO. Also serves the built web app.
- `apps/web` — React 19 + Vite + zustand SPA (`api/` REST + socket client, `store/store.ts`, `pages/`, `components/inbox/`).
- `apps/zalo-bridge` — plain Node (ESM) process holding each sale's personal Zalo Web session via the unofficial `zca-js` (FR-9.4); runs as the `zalo` container, talks to the server over HTTP with a secret derived from `ENCRYPTION_KEY`. `npm test` there; `ZALO_FAKE=1` swaps in a fake Zalo for `scripts/zalo-smoke.mjs`.

## Spec-driven

Read the spec before changing behaviour, and update it with the change:
- `specs/01-requirements.md` — FR/NFR numbered requirements
- `specs/02-design.md` — architecture, data model, flows, API, lead payload (§7)
- `specs/03-tasks.md` — task list/status

Code references requirements with comments like `// spec: FR-4.12` or `/** FR-1.8 — ... */`. Keep doing this for new code.

## Commands

From the repo root:
```
npm run install:all     # install server + web deps
npm run build           # web (tsc -b && vite build) then server (nest build)
npm run dev:server      # nest --watch, http://localhost:3000/api
npm run dev:web         # vite, http://localhost:5173
npm test                # server jest unit tests
npm run demo            # fake page + agents (lan@/minh@demo.local / demo123) + signed webhooks, server must be running
```
`.claude/launch.json` defines `server` (via `apps/server/scripts/dev.cjs`, which runs the Nest CLI with the current Node binary so better-sqlite3 matches) and `web` preview configs.

Single test / typecheck (in `apps/server`):
```
npx jest src/modules/leads/lead-push.spec.ts
npx jest -t "duplicate"
npm run typecheck
```
Jest `rootDir` is `src`, tests are `*.spec.ts` next to the code. There are no web tests.

### End-to-end smoke scripts (`apps/server/scripts/*-smoke.mjs`)

They need no Facebook: they insert a fake page row (token encrypted with `ENCRYPTION_KEY`) into the SQLite DB and send webhooks signed with `FB_APP_SECRET=test`. Start a built server on a fresh DB, then run the script from `apps/server`:
```
# bash, in apps/server, with ENCRYPTION_KEY exported from .env
MESSAGE_SYNC=off PORT=3999 SQLITE_PATH=./data/smoke.sqlite FB_APP_SECRET=test FB_VERIFY_TOKEN=my-verify-token node dist/main.js
node scripts/smoke.mjs http://localhost:3999 ./data/smoke.sqlite
```
- `zalo-smoke.mjs` Zalo cá nhân: also start the bridge with `ZALO_FAKE=1 ZALO_BRIDGE_PORT=3101 ZALO_SERVER_URL=http://localhost:3999/api ZALO_SEND_DELAY_MS=0-0 ZALO_DATA_DIR=./data/zalo-smoke node ../zalo-bridge/src/index.mjs` and the server with `ZALO_BRIDGE_URL=http://localhost:3101`.
- `smoke.mjs` core inbox/routing; `tiered-smoke`, `spread-smoke`, `score-smoke` routing modules; `qr-smoke` quick replies.
- `telegram-smoke.mjs` (FR-9.5 Telegram cá nhân) — start the server with `TELEGRAM_FAKE=1` (fake Telegram + `/api/dev/telegram-fake/*`); `--keep` leaves the data for a look in the browser.
- `comments-smoke.mjs` runs a fake Graph API on :3998 — start the server with `GRAPH_BASE_URL=http://localhost:3998` too (`GraphClient` honours that env var).
- Seed admin login on a local DB: `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`.
- On Windows, stop the background server from PowerShell, not from inside a Bash command (the kill matches the Bash process itself):
  `Get-CimInstance Win32_Process | ? { $_.CommandLine -like "*dist[/]main.js*" } | % { Stop-Process -Id $_.ProcessId -Force }`

## Architecture

**Event bus between modules (NFR-2).** Modules call each other's services via DI for queries, but side effects go through `@nestjs/event-emitter` events declared in `apps/server/src/common/events.ts` (`message.received`, `conversation.updated`, `comment.received`, `presence.available`, …). New features (e.g. a bot, alerts, Telegram notify) should be new `@OnEvent` listeners rather than edits to inbound/outbound code. The realtime gateway (`modules/realtime`) forwards these events to browsers over Socket.IO.

**Channel abstraction.** `modules/channels/core` defines `ChannelAdapter` and channel-agnostic `InboundEvent` / `CommentEvent` types; `channels/facebook` implements it (webhook controller with raw-body HMAC signature check, `FacebookAdapter.parseWebhook` / `parseComments`, `GraphClient`). Other channels plug in via `ChannelRegistry`.

**Message flow.** Webhook → adapter parses → `conversations/inbound.service.ts` (idempotent by message id, upserts contact, gets/creates conversation, ingests media) → emits `MESSAGE_RECEIVED` → routing assigns, lead pipeline extracts, realtime pushes. Sending: `outbound.service.ts` (24h window / HUMAN_AGENT tag). `message-sync.service.ts` periodically back-fills from Graph (disable with `MESSAGE_SYNC=off` for local tests).

**Comments (FR-1.8).** `conversations/comments.service.ts`: a `COMMENT` conversation is one commenter × one post (contact externalId `c:<fromId>`, not a PSID). Auto private reply opens/links a DM (`linkedConversationId`, `origin*`, `post*` fields), optional public reply, auto-hide (phone / negative words). COMMENT conversations are routed like DMs (sales see only their own); the DM a private reply opens goes to the sale holding the comment (`Events.CONVERSATION_QUEUED` with `assigneeId`). `CommentSyncService` polls recent posts as a fallback to the `feed` webhook.

**Routing (`modules/routing`).** The `routing` setting's `strategy` selects: `least_load`, `round_robin`, `score` (use per-user `maxConcurrent`), or module modes `tiered` (module 1, unreplied-count tiers) and `spread` (module 2, `spreadCap`) which ignore `maxConcurrent`. Presence (`modules/presence`) is in-memory per socket with grace timers; offline agents' pending conversations are requeued.

**Leads (`modules/leads`).** `extractors/` (Vietnamese phone, address with `vn-provinces.ts`, need keywords) → `lead-pipeline.service.ts` accumulates per conversation → `lead-push.service.ts` is an outbox worker pushing to the CRM with exponential retry; CRM payload shape lives in `buildPayload()`. CRM on/off and keys come from `integrations.service.ts`.

**Runtime settings.** Most business config (routing, comments, negative words, CRM, FB app credentials) is stored in the DB through `modules/settings/settings.service.ts` and edited in the web Admin page, not env. When adding a settings key, add defaults, validation in `update()`, and back-fill in `onModuleInit`. Env config is typed in `src/config/configuration.ts`.

**Schema.** No migrations: TypeORM `synchronize` (`DB_SYNC`, default true) is on, including in production — new columns must be nullable or have defaults. Entities are in `src/database/entities` (`ALL_ENTITIES`). Page tokens and secrets are AES-GCM encrypted (`common/crypto.util.ts`, `ENCRYPTION_KEY`).

**Serialization.** API responses for conversations go through `conversations/conversation.serializer.ts`; add new entity fields there and to `apps/web/src/types.ts`.

## Deployment

Production is a VPS running `docker-compose.vps.yml` (Postgres + app on 127.0.0.1:3000 behind aaPanel's Nginx, one aaPanel website per domain, see `D:/Chatbot-backup/RESTORE.md`) in `/opt/inbox`. Deploy = build locally, ship sources, rebuild the container:
```
npm run build && tar czf - apps/server/src apps/web/src apps/server/scripts specs | ssh -i ~/.ssh/inbox_vps root@<vps> 'cd /opt/inbox && tar xzf - && docker compose -f docker-compose.vps.yml up -d --build'
```
then check the container logs for "successfully started". One-off DB scripts (`scripts/reextract.cjs`, `scripts/vps-demo.cjs`) run inside the container via `docker compose ... exec -T server node - < script`. Never print decrypted tokens or secrets.
