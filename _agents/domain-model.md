# Domain model

What llm-router is made of: its concepts, who may change them, and what always holds. This
file lives at `_agents/domain-model.md` and describes the code **as it is on this branch**.
Proposed changes are `M` items in `_agents/coding-standards-todos.md` and in the pull
request that makes them; they are written in here by the commit that makes them true. Use
these terms, and only these, in code, tests, docs and reviews.

## Purpose

A thin router in front of OpenAI-compatible model servers, for one operator: register
providers, group them into workspaces, serve each group as one OpenAI-compatible `/v1`, and
spread one model over several servers as a pool.

## Flow

```
client → origin guard → auth → endpoint scope → (balancer, for a pool) → proxy → provider
                                                  └→ usage reader → usage log → Postgres
web UI → origin guard → auth → GraphQL API → Postgres
first start of 2.0 → import → Postgres (once, from a 1.x router's files)
```

- A client calls `/v1` or `/w/<slug>/v1`; the endpoint scope says which providers and pools
  it may reach, the routed model id picks a provider (or a pool, whose balancer picks a
  target), and the proxy forwards the request as bytes. The scope is read from Postgres on every request.
- The operator manages providers, workspaces and pools through the web UI, which calls
  the GraphQL API at `/graphql`, which reads and writes Postgres.

Dependencies point from specific to general: `graphql` and `gateway` know `db`, `config`, `usage` and
`core`, and `graphql` knows `gateway` for model listings and pool load; `auth` knows `config`; nothing
knows `http`.

## Actors

| Actor | Is | Reaches the system through | May change |
|---|---|---|---|
| Operator | The one person who runs the router | The web UI and the GraphQL API, with the bearer token when `LLM_ROUTER_TOKEN` is set | Providers, workspaces, pools; can reset usage. Settings are environment variables |
| Client | An app or SDK using a model | A `/v1` endpoint, with the bearer token; browsers only from an allowed origin | Nothing stored, except the usage its requests add and, while a request runs, its target's in-flight count |

## Lifecycles

### Provider

```
(none) --create, by operator--> enabled <--toggle--> disabled --delete--> (gone)
```

Deleting one deletes its memberships, its pool targets and its usage rows (foreign keys,
`on delete cascade`), and drops its cached model listing.

### Workspace

```
(none) --create--> enabled <--toggle--> disabled --delete--> (gone)
```

Renaming one keeps its slug, and so its URL; setting a new slug moves it. Deleting one keeps its usage rows, without a
workspace (`on delete set null`). A disabled workspace answers 404.

### Pool

```
(none) --create--> enabled <--toggle--> disabled --delete--> (gone)
```

Deleting one takes it off every workspace (`workspace_pools`, `on delete cascade`). It has no rename: its name is the
model id clients send.

### Pool lease (in-flight slot)

```
(none) --balancer picks the target--> held --answer ends, client leaves, or the provider fails--> released
```

Held from `routeBody` to `proxyToProvider`'s `finally`. Counts are in memory and start at
zero on a restart.

### Model listing (cache)

```
(none) --listed--> fresh --modelListCacheSeconds pass, or the provider is saved--> stale --listed--> fresh
```

A listing is keyed by provider id and kept while its `updatedAt` is unchanged. A failed
listing is not kept. `?refresh=true` drops the entry before listing.

### Usage row

```
(none) --2xx answer counted--> row (its day, workspace, provider, model, tokens)
```

A row is written after the answer, and shutdown waits for the ones in progress. Only the last
`detailDays` are listed by day; older rows stay in the totals. Rows imported from 1.x may count
several requests and have no day. The `resetUsage` mutation removes all.

## Invariants

| Invariant | Enforced by |
|---|---|
| A provider's API key never appears in a `/graphql` answer | `graphql/build-schema.ts` (the column is excluded; `apiKeySet` and `setProviderApiKey` in `router-fields.ts`), pinned by a test |
| A provider name never holds `/`, so a routed model id splits at its first `/` | `providerNameSchema`, `splitNamespacedModel` |
| `/graphql` refuses with GraphQL errors coded in `extensions.code`, its door and backend misses with `{ error, code, detail? }`; everything under `/v1` uses OpenAI's envelope | `graphql/database-errors.ts`, `http/error-middleware.ts`, `gateway/openai-error.ts` |
| One handler serves `/v1` and `/w/:slug/v1`; only the scope differs | `createEndpointRouter` |
| The proxy sends on the provider's bytes untouched; the one change to a request is `stream_options.include_usage` on a streamed completion | `proxyToProvider`, `withStreamUsage` |
| Only a 2xx answer is counted | `proxyToProvider` |
| A member, pool target, workspace pool and usage row point at a provider, pool or workspace that exists | foreign keys; the `set…` mutations refuse an unknown id (`assertProvidersExist` and the pool check in `graphql/router-fields.ts`) |
| A provider name, workspace slug and pool name are unique | `uq_providers_name`, `uq_workspaces_slug`, `uq_pools_name` |
| Every request a provider answered with a 2xx is one usage row | `UsageLog.record`, called by `proxyToProvider` |
| A pool name never holds `/`, so it is never a provider's model id | `poolNameSchema` |
| Every pool lease is released exactly once | `proxyToProvider`'s `finally`; `release` is idempotent |
| A request that shares a sticky key with others goes to the same target while it is available and, with bounded load on, under the bound | `PoolBalancer.pickSticky` |

## Glossary

### Setup

- **Provider:** an OpenAI-compatible model server the router forwards to: its base URL
  (version path included), an optional API key and extra headers. It can be disabled
  without deleting it. Owner: the `providers` table; `providerConfigSchema` in
  `shared/src/config.ts` is its shape in the UI.
- **Workspace:** a named set of providers, each with an optional list of the models it
  exposes, served as its own endpoint at `/w/<slug>/v1`. Owner: the `workspaces` table;
  `workspaceConfigSchema` in the UI.
- **Member:** one provider's place in a workspace: whether it is on, and its model
  allowlist. Owner: the `workspace_members` table; `ScopeMember` once resolved.
- **Slug:** a workspace's name in URLs. It stays the same when the workspace is renamed, and
  changes only when it is set, which moves the URL. Owner: `workspaceSlugSchema`.
- **Pool:** one model id, the pool's name, served by several servers. The router picks the
  server for each request. Owner: the `pools` table; `poolConfigSchema` in the UI.
- **Target:** one place a pool can send a request: a provider and the model's id there.
  Owner: the `pool_targets` table, in `position` order; `PoolCandidate` once its provider
  is known to be enabled.
- **Strategy:** how a pool places a request no sticky key decides: least busy, round robin
  or random. Owner: `PoolStrategy`, `PICK_BY_STRATEGY` in `gateway/balancer.ts`.
- **Affinity (sticky):** keeping requests that share a key on the same target, so its
  prompt cache is reused. Owner: `PoolAffinity`; the key from `affinityKey` in
  `gateway/affinity.ts`.
- **Bounded load (load factor):** an optional limit that lets a sticky request leave a
  target running more than the factor times the pool's average. Owner: `maxLoadFactor`.
- **Settings:** the router's own options: port, host, bearer token, allowed origins,
  response timeout. They are environment variables, read at start. Owner:
  `server/src/config/env.ts`.

### Calling models

- **Endpoint:** one OpenAI-compatible `/v1`: the global one over every enabled provider, or
  a workspace's. Owner: `createEndpointRouter` in `gateway/routes.ts`.
- **Routed model id:** the model name a client sends, `<provider>/<model id at the
  provider>`, or a pool's name. Owner: `gateway/naming.ts`; pools in `routeBody`.
- **In flight (load):** the requests sent to a target that have not finished. Owner:
  `PoolBalancer`; the `poolLoad` query.
- **Model listing:** the models an endpoint offers, merged from each provider's own list
  and cached briefly. A provider that can't be listed is skipped. Owner: `ModelCatalog`,
  `listScopeModels` in `gateway/models.ts`.

### Usage

- **Usage:** request and token counts, as the providers report them, by day, workspace,
  provider and model. Owner: the `usage` table, a row per answered request, written by
  `UsageLog` (`usage/log.ts`) and summed by `readUsage` (`usage/summary.ts`).

### Internals

- **Database:** Postgres 18 or later, holding every provider, workspace, pool and usage
  row. Owner: `server/src/db/` (tables, relations, client).
- **Import:** the one-off move of a 1.x router's files into an empty database, which then
  renames them `*.imported`. Owner: `config/import.ts`.
- **Effective auth:** whether a bearer token is required: only when `LLM_ROUTER_TOKEN` is
  set and `SECURE_LOCAL_NET` is not. Owner: `config/effective-auth.ts`. It goes in #21.
- **Endpoint scope:** the providers and pools one endpoint may reach, with each member's
  allowlist and each pool's candidates. Owner: `gateway/endpoint-scope.ts`.
- **Balancer:** picks a pool's target per request and holds its in-flight slot as a lease.
  Owner: `PoolBalancer` in `gateway/balancer.ts`.
- **Proxy:** forwards a JSON POST to the provider its model names and pipes the answer
  back. Owner: `gateway/proxy.ts`.
- **Usage reader:** reads the provider's token counts out of a response as it passes.
  Owner: `usage/reader.ts`.
- **GraphQL API:** `/graphql`, which the web UI calls: CRUD generated from the tables, and
  the router's own fields (listings, pool load, usage, the `set…` mutations). Owner:
  `server/src/graphql/`.
- **API client / server state (app):** the app's typed GraphQL documents, mapped to the
  shared shapes, and the query hooks over them. Owner: `app/src/lib/api.ts`, `queries.ts`;
  the types are generated by `app/codegen.ts`.
- **Usage scope (app):** which provider's or workspace's counts a view shows, as
  `{ kind, id }`. Owner: `app/src/components/domain/usage`.

## Explain test

The operator registers providers, groups them into workspaces and spreads a model over
several targets as a pool, through the GraphQL API, which saves them in the database. A client calls an endpoint; its endpoint scope says which providers and pools it may
reach, and the routed model id names a provider, or a pool whose balancer picks a target by
affinity or strategy and holds its in-flight slot. The proxy forwards the request, pipes the
answer back untouched and releases the slot. As the answer passes, the usage
reader takes the provider's token counts, and once it ends the usage log writes them as a
row under the day, workspace, provider and model.
