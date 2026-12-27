# AiCodeProBackend

Backend for AiCode Pro: a JSON-powered **marketplace** (skills, prompts,
sub-agents), the **AICore toolchain registry** that `aic setup` curls, and
**connectors** (WhatsApp via Baileys) backed by Postgres. Clients are the
Android app and **web browsers** (see [Web clients](#web-clients-browser)): the
API answers CORS preflight requests, so a web page can call it directly.

Marketplace data lives under `data/marketplace/`. Toolchain metadata lives
under `data/toolchain/`. Large binaries are stored in Cloudflare R2, not in
this git repo. Connector data (users, devices, links, optional DB sessions)
lives in Postgres; see [Connectors](#connectors-prefix-apiconnectors).

## Run

```bash
npm install
npm start
```

Defaults to `0.0.0.0:8787`. Override with `HOST` / `PORT` env vars,
or `LOG_LEVEL` for logging (`error`, `warn`, `info`, `debug`).

Environment variables come from the real environment and from a `.env` file
in the project root if one exists (see `.env.example`). Copy it first:

```bash
cp .env.example .env   # then fill in values, e.g. DATABASE_URL
```

`.env` is git-ignored, so secrets are never committed. Real environment
variables (such as Render dashboard values) override `.env`.

```bash
PORT=9000 npm start
```

### CORS (browser clients)

Every response carries the `access-control-*` headers and `OPTIONS` preflight
requests are answered with `204`, so a browser can call the API from another
origin (`https://app.example.com` -> this API).

| Variable | Default | Purpose |
| --- | --- | --- |
| `CORS_ORIGINS` | `*` | Allowed origins, comma separated. `*` allows any origin |
| `CORS_ALLOWED_HEADERS` | - | Extra request headers allowed in preflight |
| `CORS_ALLOW_CREDENTIALS` | `false` | Send `access-control-allow-credentials` (cookies are not used) |
| `CORS_MAX_AGE` | `86400` | How long a browser may cache the preflight result (seconds) |

Auth always travels in headers (`x-web-token`, `x-api-key`,
`x-firebase-fid`, `Authorization`), never in cookies.

## API (v1, prefix `/api/marketplace`)

| Method | Path        | Query params                     | Description                                              |
| ------ | ----------- | -------------------------------- | -------------------------------------------------------- |
| GET    | `/categories` | -                              | All categories with computed `skillCount`                |
| GET    | `/skills`   | `category`, `page`, `pageSize`   | Paginated skill list (summaries, no instruction bodies)  |
| GET    | `/skills/:id` | -                              | Full skill detail incl. instruction markdown             |
| GET    | `/prompts`  | `page`, `pageSize`               | Paginated prompt-fragment list                           |
| GET    | `/prompts/:id` | -                             | Fragment detail: `title` + `body` markdown               |
| GET    | `/subagents` | `page`, `pageSize`              | Paginated sub-agent list                                 |
| GET    | `/subagents/:id` | -                           | Full sub-agent definition (prompt, mode, inject, tools)  |
| GET    | `/api/health` (root) | -                       | Liveness probe                                           |

## API (toolchain, prefix `/api/toolchain`)

JSON configs under `data/toolchain/` describe channels, versions and
components. Artifact bytes go to R2. Until R2 env vars are set, manifests
still return metadata with empty `url` / `sha256`.

| Method | Path | Query | Description |
| --- | --- | --- | --- |
| GET | `/status` | - | R2 flag, channels, component upload state |
| GET | `/manifest` | `channel`, `arch`, `profile` | What `aic setup android` downloads |
| GET | `/components` | - | Component summaries |
| GET | `/components/:id` | - | Full component record (incl. R2 overlay) |
| PUT | `/upload` | `component`, `arch`, `filename`, `sha256` | Binary upload to R2 |

`arch` is `linux-arm64`, `linux-x64` or `any`. `profile` is `minimal` or `full`.

Set these on Render before uploading:

- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET_NAME`
- `R2_ENDPOINT`
- `R2_PUBLIC_URL`
- `TOOLCHAIN_UPLOAD_TOKEN`

```
# Upload android.jar archive after the env vars are in place
curl -X PUT \
  "$HOST/api/toolchain/upload?component=android-platform-34&arch=any&filename=android-34.tar.gz" \
  -H "X-Toolchain-Token: $TOOLCHAIN_UPLOAD_TOKEN" \
  -H "Content-Type: application/octet-stream" \
  --data-binary @android-34.tar.gz
```

`aic setup android` then:

```
GET /api/toolchain/manifest?channel=stable&arch=linux-arm64&profile=minimal
```

and downloads each component whose `sha256` is filled in.

All three list endpoints share the envelope below. PageSize clamps to
`[1, 100]`, default 20.

```json
{
  "items": [],
  "page": 1,
  "pageSize": 20,
  "total": 12,
  "totalPages": 1
}
```

Errors always render as `{ "error": { "code": "...", "message": "..." } }`
with a proper status code (`400` bad query, `404` unknown route/skill).

### Item shape (summary)

```json
{
  "id": "10000001",
  "categoryId": "backend",
  "name": "Rest Api Design Review",
  "description": "...",
  "creator": "AiCode Team",
  "publishedAt": "2026-09-02T10:00:00.000Z",
  "version": "1.1.0",
  "scope": "project",
  "requiredTools": []
}
```

Detail responses add a single `instructions` string containing markdown.

## Data format

Categories live in `data/marketplace/categories.json`:

```json
{ "categories": [ { "id": "backend", "name": "Backend", "order": 1 } ] }
```

Every skill is its own file in `data/marketplace/skills/` (any file name;
`<id>-<slug>.json` is the convention). Registry rules:

- `id`: required, 8-digit string, unique.
- `categoryId`: required, must exist in categories.json.
- `name`: required, max 64 chars, no directory-hostile characters
  (`/ \ : * ? " < > |`) - the Android app creates skill directories from it.
- `description`, `instructions`: required (instructions = markdown body).
- `creator`, `publishedAt`, `version`, `scope`, `requiredTools`: optional,
  defaulted (`scope` defaults to `project`).

The registry scans each folder once at startup. Broken files never crash the
server: the problem is logged as a warning and the entry is skipped. Restart
to pick up data changes.

## Prompts collection

`data/marketplace/prompts/`, one JSON per fragment, ids prefixed `20`.
Summary = base fields (`id`, `name`, `description`, `creator`, `publishedAt`,
`version`). Detail adds `title` and `body` (markdown). The Android app stores
prompt fragments as `<NN>-<title>.md` files, content `<!-- description -->`
line + body; it picks its own 2-digit number, so none is stored here.
Validation: `body` required, `<= 100000`; `title` optional (defaults to name);
`description` optional, `<= 500`.

## Sub-agents collection

`data/marketplace/subagents/`, one JSON per definition, ids prefixed `30`.
Field names mirror the app's agent-definition markdown frontmatter exactly:
detail = base fields + `prompt` (required), plus all optional:

- `mode`: `build` | `plan` | `ask` (omitted = inherit from session)
- `reasoningEffort`: `low` | `medium` | `high` | `xhigh`
- `inject`: array of `base` | `mainRules` | `skills` | `memory` |
  `projectRules`, or the single sentinel `["none"]`
- `allowedTools` / `disallowedTools`: string arrays
- `providerId`, `model`: optional strings

`name` must satisfy the device rules: max 40 chars, no `/ \ : * ? " < > |`
(the app writes the definition to `agents/<name>.md`).

## Connectors (prefix `/api/connectors`)

Connectors link a user's own accounts (WhatsApp first) to the agent. Every
link belongs to a **user** and a **device** (the mobile app's Firebase
Installation ID, `FID`), so the app knows which phone started the link.

Connector data is stored in Postgres. Put the connection URL in `DATABASE_URL`
(in `.env` for local runs, or in the Render dashboard env vars). SQL
migrations live in `migrations/`
and are applied automatically at startup (`DB_AUTO_MIGRATE=true` by default).
You can also run them by hand with `npm run migrate` (needs `DATABASE_URL`).
If `DATABASE_URL` is not set, the marketplace and toolchain still work and
connector data routes answer `503 DATABASE_NOT_CONFIGURED`.

### Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | - | Postgres connection URL (required for connectors) |
| `DATABASE_SSL` | `false` | Set `true` for hosts that need SSL to Postgres (e.g. external Render URL) |
| `DB_AUTO_MIGRATE` | `true` | Apply pending migrations in `migrations/` at startup |
| `CONNECTOR_SESSION_STORAGE` | `db` when `DATABASE_URL` is set, else `disk` | Default Baileys session storage |
| `CONNECTOR_SESSIONS_DIR` | `data/connectors/sessions` | Folder for `disk` session storage |
| `CONNECTOR_QR_WAIT_MS` | `10000` | How long link/connect waits for the first QR code or login |
| `CONNECTOR_RESTORE_SESSIONS` | `true` | Re-open saved `linked`/`disconnected` links at startup |
| `FIREBASE_PROJECT_ID` | - | Enables Firebase ID token auth (authMode `firebase`) |
| `AGENT_LLM_API_KEY` | - | Key for the auto-reply agent (OpenAI-compatible). `OPENAI_API_KEY` works too |
| `AGENT_LLM_BASE_URL` | `https://api.openai.com/v1` | Chat completions base URL for the agent |
| `AGENT_LLM_MODEL` | `gpt-4o-mini` | Default agent model when a link sets none |
| `AGENT_MAX_STEPS` | `6` | Most tool steps one auto-reply may take |
| `AGENT_MAX_HISTORY` | `20` | Default number of older messages the agent reads |

### Users, auth modes and devices

`POST /users` creates a user and attaches its first auth mode. Later requests
authenticate with one of:

| Header | Auth mode | How it resolves |
| --- | --- | --- |
| `x-web-token: aicw_...` | `web` | `user_identities` row (`auth_mode='web'`, subject = sha256 of the token). Issued to browser clients, kept in localStorage |
| `x-api-key: aic_...` | `api_key` | `user_identities` row (`auth_mode='api_key'`, subject = sha256 of the key) |
| `x-firebase-fid: <FID>` | `device` | `devices` row registered to a user |
| `Authorization: Bearer <Firebase ID token>` | `firebase` | RS256 token verified against Google's keys, subject = Firebase uid (needs `FIREBASE_PROJECT_ID`) |

`Authorization: Bearer aicw_...` is accepted as a web token too.

API keys and web tokens are shown once at creation and stored only as a sha256
hash. A Firebase installation ID (FID) identifies a device; it is not a secret,
so use `api_key`, `web` or a verified Firebase token when you need real
protection. The first authenticated `firebase` request creates the user
automatically.

### Endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/providers` | Connector catalog (WhatsApp available, storage modes) |
| POST | `/users` | Register a user: body `{ authMode: "api_key" \| "device" \| "firebase" \| "web", handle?, firebaseFid?, deviceName?, platform?, label? }` |
| GET | `/users/me` | Current user, auth modes/identities and devices |
| POST | `/users/me/devices` | Attach a device: body `{ firebaseFid, name?, platform? }` |
| POST | `/users/me/api-keys` | Create another API key: body `{ label? }` |
| GET | `/whatsapp/links` | List the user's links (optional `?deviceFid=`) |
| POST | `/whatsapp/links` | Create and connect a link: body `{ deviceFid?, sessionStorage?: "disk" \| "db" }`; returns the link with `qr` |
| GET | `/whatsapp/links/:id` | Link detail; `qr` is filled while pairing |
| POST | `/whatsapp/links/:id/connect` | Start/reconnect the socket (new QR when no valid session) |
| POST | `/whatsapp/links/:id/pairing-code` | Pair with a phone number: body `{ phoneNumber: "2348012345678" }`; returns the link with `pairingCode` |
| POST | `/whatsapp/links/:id/disconnect` | Close the socket, keep the session for a later connect |
| DELETE | `/whatsapp/links/:id` | Unlink the WhatsApp device, wipe the session, delete the link |
| GET | `/catalog` | Every connector the app supports, from `src/connectors/catalog.json` |
| GET | `/whatsapp/tools` | The WhatsApp agent toolset (name, category, description, parameters) |
| POST | `/whatsapp/links/:id/tools/:tool` | Run one agent tool on the link: body = tool arguments |
| GET | `/whatsapp/links/:id/settings` | Connector settings, defaults and the tool list |
| PUT | `/whatsapp/links/:id/settings` | Save settings: `{ autoReply, replyTo, model, fallbackModels, systemPrompt, allowedTools, workspace, historyLimit, replyDelayMs, ignorePrefix }` |
| GET | `/whatsapp/links/:id/agent-chats` | Chats the auto-reply agent took part in |
| GET | `/whatsapp/links/:id/agent-chats/:chatId/messages` | Messages of one agent chat (`?limit=`) |

`deviceFid` is required unless you authenticate with `x-firebase-fid` (then
that device is used) or `x-web-token` (then the user's web device is used).
The link `status` is one of `pending` (waiting for QR scan or pairing code),
`linked`, `disconnected` (socket closed, session kept) or `logged_out`
(WhatsApp removed the device; session was wiped). `qr` is the Baileys QR
string to render in the app; it changes every ~20 seconds, so poll
`GET /whatsapp/links/:id` while `status` is `pending`.

A phone can also link without a camera: `POST /whatsapp/links/:id/pairing-code`
with the full phone number (digits, country code) returns an 8 character
`pairingCode` that the user types in WhatsApp under *Linked devices -> Link
with phone number instead*. The code expires after a few minutes; call the
endpoint again for a new one. While a code is active the link sends `qr: null`
and `pairingCode` until the phone links or the socket closes.

### WhatsApp agent tools and auto-reply

`src/connectors/catalog.json` lists the connectors the app supports. Each
connector lists its features and tool names. The WhatsApp tools live in
`src/connectors/whatsapp/tools.js`: 70 tools in the groups messaging, chats,
queries, contacts, groups, media, presence, connection and business (labels and
catalog). Run one with `POST /whatsapp/links/:id/tools/:tool` on a connected
link; the body is the tool arguments, for example
`{ "jid": "2348012345678", "text": "Hello" }`. Tools that need a stored
message (reply, edit, delete, react, forward, media download) use a per-link
cache of the last ~600 messages.

When `autoReply` is true in the link settings, new incoming messages start an
agent turn: the model gets the system prompt, the chat history, the allowed
tools and the sender text. Tool calls run on the live socket. The final reply
is sent on the link. Every chat and message is stored in
`whatsapp_agent_chats` / `whatsapp_agent_messages` (migration `0003`), which the
app shows as Agent chats. The model, fallbacks, prompt, allowed tools, workspace
and reply scope (`dm`, `groups` or `all`) come from the link settings. The
agent needs `AGENT_LLM_API_KEY`; without it, auto-reply logs a warning and does
not reply. `send_text` is always allowed; when `allowedTools` is empty the agent
uses a safe default set (text, reaction, reading chats and groups). Labels and
catalog tools need a WhatsApp Business account; they answer `supported: false`
on other accounts.

### Baileys session storage modes

Each link stores its Baileys auth state in one of two places
(`sessionStorage`, chosen at link creation):

- `disk` - normal Baileys JSON files in
  `data/connectors/sessions/<linkId>/` (one file per credential/key, via
  `useMultiFileAuthState`). Good for local runs; lost on redeploy where the
  disk is ephemeral. `data/connectors/` is git-ignored.
- `db` - one row per credential/key in the `connector_sessions` table
  (`link_id`, `key_type`, `key_id`, `value jsonb`). `creds.update` and every
  `keys.set()` are persisted to Postgres (each `keys.set()` in one
transaction), so sessions survive restarts and redeploys on hosts with
  ephemeral disks such as Render free tier. Recommended on Render.

At startup, links in `linked` or `disconnected` state are re-opened with their
saved session, so a linked WhatsApp account comes back without a new QR code.

### Example flow

```bash
HOST=http://localhost:8787

# 1. Register a user with an API key (store the returned apiKey)
curl -s -X POST "$HOST/api/connectors/users" \
  -H "Content-Type: application/json" \
  -d '{"authMode":"api_key","handle":"alice"}'

# 2. Attach the phone's Firebase installation ID
curl -s -X POST "$HOST/api/connectors/users/me/devices" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $AI_API_KEY" \
  -d '{"firebaseFid":"fAbCdEfGhIjKl","name":"Alice Pixel","platform":"android"}'

# 3. Link WhatsApp and get a QR code (default storage: db)
curl -s -X POST "$HOST/api/connectors/whatsapp/links" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $AI_API_KEY" \
  -d '{"deviceFid":"fAbCdEfGhIjKl","sessionStorage":"db"}'

# 4. Poll until linked
curl -s "$HOST/api/connectors/whatsapp/links/$LINK_ID" -H "x-api-key: $AI_API_KEY"
```

The Android app can also use `x-firebase-fid` instead of `x-api-key` for
every step after the device is registered.

### Web clients (browser)

A browser has no Firebase installation ID, so `authMode: "web"` creates the
user, a `web` device row (fid `web_<random>`, platform `web`) and an opaque
token `aicw_...`. The page keeps the token in `localStorage` and sends it as
`x-web-token`. Registration is the only public step; after that every call
uses the token, and `GET /users/me` returns the devices (including the web
device needed by the WhatsApp routes).

```bash
# 1. Register a browser client (store token + device.fid in localStorage)
curl -s -X POST "$HOST/api/connectors/users" \
  -H "Content-Type: application/json" \
  -d '{"authMode":"web","deviceName":"Chrome on macOS"}'

# 2. Check the client and its devices
curl -s "$HOST/api/connectors/users/me" -H "x-web-token: $WEB_TOKEN"

# 3. Link WhatsApp: the web device is used, no deviceFid needed
curl -s -X POST "$HOST/api/connectors/whatsapp/links" \
  -H "Content-Type: application/json" \
  -H "x-web-token: $WEB_TOKEN" \
  -d '{"sessionStorage":"db"}'

# 4. Poll while status is "pending" and render the returned qr
curl -s "$HOST/api/connectors/whatsapp/links/$LINK_ID" -H "x-web-token: $WEB_TOKEN"
```

A token is the whole identity of that browser profile: treat it like a
password and never put it in a URL.
