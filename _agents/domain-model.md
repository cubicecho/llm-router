# Domain model

What llm-router is made of: its concepts, who may change them, and what always holds. This
file lives at `.agents/domain-model.md` and describes the code **as it is on this branch**.
Proposed changes are `M` items in `.agents/coding-standards-todos.md` and in the pull
request that makes them; they are written in here by the commit that makes them true. Use
these terms, and only these, in code, tests, docs and reviews.

## Purpose

A thin router in front of OpenAI-compatible model servers, for one operator: register
providers, group them into workspaces, serve each group as one OpenAI-compatible `/v1`, and
spread one model over several servers as a pool.

## Flow

```
client → origin guard → auth → endpoint scope → (balancer, for a pool) → proxy → provider
                                                  └→ usage reader → usage store → usage.json
web UI → auth → admin API → config store → config/*.json
hand edit → config/*.json → config store (file watch)
```

- A client calls `/v1` or `/w/<slug>/v1`; the endpoint scope says which providers and pools
  it may reach, the routed model id picks a provider (or a pool, whose balancer picks a
  target), and the proxy forwards the request as bytes.
- The operator manages providers, workspaces and settings through the web UI, which calls
  the admin API, which writes through the config store.

Dependencies point from specific to general: `api` and `gateway` know `config`, `usage` and
`core`; `auth` knows `config`; nothing knows `http` or `api`.

## Actors

| Actor | Is | Reaches the system through | May change |
|---|---|---|---|
| Operator | The one person who runs the router | The web UI and the admin API, with the bearer token | Settings, providers, workspaces, pools; can reset usage |
| Operator, by hand | The same person editing files | The files under `DATA_DIR/config`, picked up by the watcher or `POST /api/reload` | The same, including keys the schemas don't know |
| Client | An app or SDK using a model | A `/v1` endpoint, with the bearer token; browsers only from an allowed origin | Nothing stored, except the usage its requests add and, while a request runs, its target's in-flight count |

## Lifecycles

### Provider

```
(none) --create, by operator--> enabled <--toggle--> disabled --delete--> (gone)
```

Deleting one removes it from every workspace's members and its targets from every pool,
drops its cached model listing and drops its usage entries.

### Workspace

```
(none) --create--> enabled <--toggle--> disabled --delete--> (gone)
                   └--rename slug--> same workspace under the new slug
```

A slug rename moves its usage entries (`renameWorkspace`); a delete keeps them, without a
workspace, under their providers (`releaseWorkspace`). A disabled workspace answers 404.

### Pool

```
(none) --create--> enabled <--toggle--> disabled --delete--> (gone)
```

Deleting one takes it off every workspace's `pools`. It has no rename: its name is the
model id clients send.

### Pool lease (in-flight slot)

```
(none) --balancer picks the target--> held --answer ends, client leaves, or the provider fails--> released
```

Held from `routeBody` to `proxyToProvider`'s `finally`. Counts are in memory and start at
zero on a restart.

### Model listing (cache)

```
(none) --listed--> fresh --modelListCacheSeconds pass, or config changes--> stale --listed--> fresh
```

A failed listing is not kept. `?refresh=true` drops the entry before listing.

### Usage entry

```
(none) --2xx answer counted--> dated entry --older than detailDays--> undated (totals only)
```

Writes wait `flushDelayMs` and are flushed on shutdown. `DELETE /api/usage` removes all.

## Invariants

| Invariant | Enforced by |
|---|---|
| A provider's API key never appears in an `/api` response | `api/routes/providers.ts` (answers `apiKeySet`), pinned by a test |
| A provider name never holds `/`, so a routed model id splits at its first `/` | `providerNameSchema`, `splitNamespacedModel` |
| `/api` errors use `{ error, code, detail? }`; everything under `/v1` uses OpenAI's envelope | `api/error-middleware.ts`, `gateway/openai-error.ts` |
| One handler serves `/v1` and `/w/:slug/v1`; only the scope differs | `createEndpointRouter` |
| The proxy sends on the provider's bytes untouched; the one change to a request is `stream_options.include_usage` on a streamed completion | `proxyToProvider`, `withStreamUsage` |
| Only a 2xx answer is counted | `proxyToProvider` |
| Config writes are atomic and 0600, and keep hand-added keys | `writeJsonAtomic`, `.loose()` schemas |
| A workspace member names an existing provider | the provider DELETE handler prunes members |
| A pool target and a workspace's pool name exist when saved through the API | `assertTargetsExist`, `assertPoolsExist`; the provider and pool DELETE handlers prune them |
| A pool name never holds `/`, so it is never a provider's model id | `poolNameSchema` |
| Every pool lease is released exactly once | `proxyToProvider`'s `finally`; `release` is idempotent |
| A request that shares a sticky key with others goes to the same target while it is available and, with bounded load on, under the bound | `PoolBalancer.pickSticky` |

## Glossary

### Setup

- **Provider:** an OpenAI-compatible model server the router forwards to: its base URL
  (version path included), an optional API key and extra headers. It can be disabled
  without deleting it. Owner: `providerConfigSchema` in `shared/src/config.ts`; stored by
  the config store in `providers/<name>.json`.
- **Workspace:** a named set of providers, each with an optional list of the models it
  exposes, served as its own endpoint at `/w/<slug>/v1`. Owner: `workspaceConfigSchema`;
  `workspaces/<slug>.json`.
- **Member:** one provider's place in a workspace: whether it is on, and its model
  allowlist. Owner: `workspaceMemberSchema`; `ScopeMember` once resolved.
- **Slug:** a workspace's name in URLs and file names. Owner: `workspaceSlugSchema`.
- **Pool:** one model id, the pool's name, served by several servers. The router picks the
  server for each request. Owner: `poolConfigSchema`; `pools/<name>.json`.
- **Target:** one place a pool can send a request: a provider and the model's id there.
  Owner: `poolTargetSchema`; `PoolCandidate` once its provider is known to be enabled.
- **Strategy:** how a pool places a request no sticky key decides: least busy, round robin
  or random. Owner: `PoolStrategy`, `PICK_BY_STRATEGY` in `gateway/balancer.ts`.
- **Affinity (sticky):** keeping requests that share a key on the same target, so its
  prompt cache is reused. Owner: `PoolAffinity`; the key from `affinityKey` in
  `gateway/affinity.ts`.
- **Bounded load (load factor):** an optional limit that lets a sticky request leave a
  target running more than the factor times the pool's average. Owner: `maxLoadFactor`.
- **Settings:** the router's own options: port, bearer token, allowed origins, response
  timeout. Owner: `settingsFileSchema`; `settings.json`.

### Calling models

- **Endpoint:** one OpenAI-compatible `/v1`: the global one over every enabled provider, or
  a workspace's. Owner: `createEndpointRouter` in `gateway/routes.ts`.
- **Routed model id:** the model name a client sends, `<provider>/<model id at the
  provider>`, or a pool's name. Owner: `gateway/naming.ts`; pools in `routeBody`.
- **In flight (load):** the requests sent to a target that have not finished. Owner:
  `PoolBalancer`; `GET /api/pools/:name/load`.
- **Model listing:** the models an endpoint offers, merged from each provider's own list
  and cached briefly. A provider that can't be listed is skipped. Owner: `ModelCatalog`,
  `listScopeModels` in `gateway/models.ts`.

### Usage

- **Usage:** request and token counts, as the providers report them, by day, workspace,
  provider and model. Owner: `UsageStore` in `usage/store.ts`; `usage.json`.

### Internals

- **Config store:** settings, providers and workspaces held in memory and in the files
  under `DATA_DIR/config`, watched for hand edits. Owner: `config/store.ts`, with one
  `ConfigCollection` per kind.
- **Effective auth:** whether a bearer token is required and which one, after the
  environment overrides the settings. Owner: `config/effective-auth.ts`.
- **Endpoint scope:** the providers and pools one endpoint may reach, with each member's
  allowlist and each pool's candidates. Owner: `gateway/endpoint-scope.ts`.
- **Balancer:** picks a pool's target per request and holds its in-flight slot as a lease.
  Owner: `PoolBalancer` in `gateway/balancer.ts`.
- **Proxy:** forwards a JSON POST to the provider its model names and pipes the answer
  back. Owner: `gateway/proxy.ts`.
- **Usage reader:** reads the provider's token counts out of a response as it passes.
  Owner: `usage/reader.ts`.
- **Admin API:** the `/api` routes the web UI calls. Owner: `server/src/api/`.
- **API client / server state (app):** the app's typed calls to `/api` and the query hooks
  over them. Owner: `app/src/lib/api.ts`, `queries.ts`.
- **Usage scope (app):** which provider's or workspace's counts a view shows, as
  `{ kind, id }`. Owner: `app/src/components/domain/usage`.

## Explain test

The operator registers providers, groups them into workspaces and spreads a model over
several targets as a pool, through the admin API, which saves them through the config
store. A client calls an endpoint; its endpoint scope says which providers and pools it may
reach, and the routed model id names a provider, or a pool whose balancer picks a target by
affinity or strategy and holds its in-flight slot. The proxy forwards the request, pipes the
answer back untouched and releases the slot. As the answer passes, the usage
reader takes the provider's token counts and usage adds them under the day, workspace,
provider and model.
