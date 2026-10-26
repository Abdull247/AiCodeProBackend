# AiCodeProBackend

Mini marketplace backend for AiCode Pro: serves **skills**, **prompts** and
**sub-agents** from plain JSON files under `data/marketplace/`.

Zero runtime dependencies beyond [Fastify](https://fastify.dev).

## Run

```bash
npm install
npm start
```

Defaults to `0.0.0.0:8787`. Override with `HOST` / `PORT` env vars,
or `LOG_LEVEL` for logging (`error`, `warn`, `info`, `debug`).

```bash
PORT=9000 npm start
```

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
