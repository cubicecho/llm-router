# AGENTS.md — llm-router

llm-router is a thin router in front of OpenAI-compatible model servers. The
operator registers **providers** (a base URL, an optional API key, extra
headers), groups them into **workspaces**, and each workspace serves one
OpenAI-compatible `/v1` at `/w/<slug>/v1` that lists and routes to every model
its members offer. `/v1` is the same over every enabled provider. Model ids are
`<provider>/<upstream id>`, or a **pool**'s name: one model served by several
targets (a provider and its model id), placed by the router. Requests are
forwarded as bytes: nothing is translated between API formats.

It mirrors its sibling [mcp-router](https://github.com/cubicecho/mcp-router) in layout and tooling. Design
decisions and their reasons are in [`README.md`](README.md).

Monorepo (npm workspaces): `shared/` (zod schemas and types, the contract),
`server/` (Express 5), `app/` (React, Vite, cubeui).

`server/src/` holds only `index.ts` (the entry) at its root:

| Folder | Holds |
| --- | --- |
| `core/` | what every other folder reads: defaults, errors, version |
| `config/` | env flags and the config store (the JSON files under `DATA_DIR/config`) |
| `db/` | the Postgres tables (one file each in `tables/`) and their relations; nothing reads them yet (#18) |
| `http/` | the Express app (`createApp`) and server timeouts; shutdown and static files are `@cubicecho/server-kit/http` |
| `auth/` | bearer-token and origin guards |
| `api/` | the admin REST routes under `/api` and their error middleware |
| `gateway/` | the `/v1` endpoints: model naming, scopes, model listing, the proxy, the pool balancer |
| `usage/` | request and token counts: reading them out of responses, keeping them in `DATA_DIR/usage.json` |

## Commands

All from the repo root.

```bash
npm run dev              # server (watch, port 3001) + Vite (port 3000, proxies /api, /v1, /w, /props)
npm run check            # biome check --write + tsc --noEmit for all three packages
npm test                 # vitest: server (node), app (jsdom), then the stories in Chromium
npm run storybook        # Storybook dev server (port 6006)
npx playwright install chromium-headless-shell   # once per machine, for the stories project
npm run build            # app (vite build); the server runs from its TypeScript sources
npm run db:generate      # a migration in server/drizzle for changed tables; commit it
npm run db:up            # a local Postgres 18 for development (port 5440)
npm run start            # node server/src/index.ts, serving app/dist on port 3000
docker compose up        # the container, with ./data mounted at /data
```

A single story file: `cd app && npx vitest run -c vitest.stories.config.ts src/routes/index.stories.tsx`.

## Things that are easy to get wrong

- **A provider's `apiKey` never leaves the server.** `/api` answers with
  `apiKeySet: boolean`. A `PATCH` without `apiKey` keeps the stored key, and
  `apiKey: null` removes it. A test asserts the key appears in no `/api`
  response; keep it passing. `headers` are not secret and are returned.
- **Two error envelopes.** `/api` answers `{ error, code, detail? }`
  (`shared/src/wire.ts`). Everything under `/v1` answers OpenAI's
  `{ error: { message, type, code } }` (`gateway/openai-error.ts`), including
  the auth and origin refusals, so client SDKs report them properly.
- **A model id splits at its first `/`.** Provider names cannot contain `/`
  (`providerNameSchema`), upstream ids can (`openrouter/anthropic/claude-opus-5-5`).
- **A model id without `/` names a pool.** `routeBody` hands it to the
  `PoolBalancer` (`gateway/balancer.ts`), which skips targets of disabled
  providers and picks by sticky key (`gateway/affinity.ts`, rendezvous hashing,
  optional bounded load) or by strategy. The lease it returns holds an
  in-flight slot; `proxyToProvider` releases it in a `finally`, so every exit
  path frees it. Counts are in memory only.
- **Pools are global; a workspace lists the ones it serves** (`pools`), and a
  pool's targets need not be the workspace's members. Deleting a provider
  removes its targets from every pool; deleting a pool takes it off every
  workspace.
- **One handler serves both `/v1` and `/w/:slug/v1`.** The difference is the
  scope from `gateway/endpoint-scope.ts`; do not fork the handlers.
- **A provider's `baseUrl` includes its version path** (`https://api.openai.com/v1`,
  `http://localhost:11434/v1`). The router appends only the rest (`/models`,
  `/chat/completions`).
- **Model listings are cached** per provider for
  `GATEWAY_DEFAULTS.modelListCacheSeconds` and dropped when the config changes.
  `GET /api/providers/:name/models?refresh=true` skips the cache.
- **Deleting a provider prunes it from every workspace.** A workspace `PATCH`
  replaces `members` whole, so the UI always sends the full map.
- **Config writes are atomic and 0600** (temp file, `chmod`, `rename`), and
  files are parsed with `.loose()` so hand-added keys survive a round trip.
  The store watches the files (chokidar); `POST /api/reload` forces a reload.
- **Usage is counted in the proxy, from the provider's own numbers.** The
  response is piped through a tap that feeds `usage/reader.ts`; the bytes sent
  on are untouched. The one change to a request is
  `stream_options.include_usage` on a streamed completion (`withStreamUsage`),
  without which a stream reports no counts. A provider that refuses it is
  asked again without it and remembered in `StreamUsageRefusals` (in memory,
  per name and base URL). Only a 2xx answer is counted.
- **A llama.cpp provider's listing carries its served window.** The catalog asks
  `/props` per running model when it caches the listing
  (`gateway/served-window.ts`) and adds `context_length`. `/props` and
  `/w/<slug>/props` are also forwarded (`gateway/props.ts`), at the root beside
  each `/v1`, because that is where a client looks for llama.cpp's.
- **Nothing under a backend prefix falls back to the SPA.** `BACKEND_PATH_PREFIXES`
  in `http/app.ts` names them; a miss under one is a JSON 404. Add a prefix there
  when adding a route outside `/api` and `/v1`.
- **`usage.json` sits outside `config/`** so the config watcher does not reload
  on every flush. Writes are debounced (`USAGE_DEFAULTS.flushDelayMs`) and
  flushed on shutdown. Deleting a provider drops its counts.
- **Usage is one flat list of entries** keyed by day, workspace, provider and
  model (`usage/store.ts`); every view in `GET /api/usage` is a sum over it. A
  day is the server's local day (`usage/day.ts`). Days older than
  `USAGE_DEFAULTS.detailDays` lose their day and stay in the totals, so a
  provider's totals can exceed the sum of its `days`. An entry has no
  `workspace` when the request came through the plain `/v1`.
- **A workspace's usage follows its slug.** A rename moves the counts
  (`renameWorkspace`), a delete keeps them under the providers
  (`releaseWorkspace`). `DELETE /api/usage` resets everything.
- **`app/src/routeTree.gen.ts` is committed.** CI type-checks before it builds,
  so the tree has to be there. Regenerate it with `npx vite build` in `app/`
  after adding or renaming a route (`tsr generate` crashes under Node 26).
- **`app/src/components/ui/`, `app/src/components/*.tsx` and the listed
  `app/src/lib` files are vendored cubeui**, installed with
  `npx shadcn@latest add @cubeui/<item>`. Do not edit them or write stories for
  them; the linter is off for them in `biome.json`.
- **Storybook merges a story's `parameters` into the meta's key by key.** An
  object or array answer in `parameters.api` that must replace the meta's is
  given as a function (`() => workspace({ members: {} })`).
- **Submit buttons stay on the default variant.** The `positive` variant fails
  axe's contrast check while hovered.

## Git

- Conventional Commits; semantic-release derives versions and image tags from
  them on `main`.
- No `Co-Authored-By` trailers or other AI attribution.
- `npm run check && npm test` before every commit.

## CI / Release

- `.github/workflows/ci.yml`: check, test and build on every push and PR to `main`.
- `.github/workflows/release.yml`: after CI passes on `main`, semantic-release
  cuts a release and pushes the Docker image to `ghcr.io/<repo>` and Docker Hub.
  Needs the repo secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`.
- `.github/workflows/pages.yml`: builds `site/` and deploys it to
  <https://cubicecho.github.io/llm-router/> on pushes to `main` that touch it.

## The project site

`site/` is a one-page Eleventy site scaffolded from
[cubesite](https://github.com/cubicecho/cubesite). It has its own
`package.json` and lockfile, is not an npm workspace, and is left out of Biome
and the Docker image. `cd site && npm install && npm run dev` previews it.

- Content is `site/src/index.njk` and `site/src/_data/site.js`; project-only
  styles go in `site/src/css/site.css`.
- `cubesite.css`, `mark.njk` and the two SVGs under `assets/` are vendored.
  Do not edit them here: change cubesite and re-sync with
  `node ../../cubesite/scripts/scaffold.mjs . --theme`.
- The site is served under `/llm-router/`, so every internal link and asset
  goes through the `| url` filter.
