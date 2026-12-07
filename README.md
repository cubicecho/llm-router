# llm-router

One OpenAI-compatible endpoint in front of several model servers.
Site: <https://cubicecho.github.io/llm-router/>

Register **providers** (OpenAI, OpenRouter, Ollama, llama.cpp, vLLM, anything
that speaks the OpenAI API), group them into **workspaces**, and point a client
at a workspace. The client sees one `/v1` that lists every model the
workspace's providers offer and routes each request to the right one. A
**pool** serves one model from several servers under one name, spreading the
load while keeping a conversation on the server that has its prompt cached.

It is the model-server counterpart of
[mcp-router](https://github.com/cubicecho/mcp-router), and is built the same way.

## Quick start

The router keeps everything in Postgres 18 or later. From source, with Node 26:

```bash
npm install
cp .env.example .env
npm run db:up        # a local Postgres, in Docker
npm run dev          # UI on http://localhost:3000
```

**2.0 has no auth.** Anyone who can reach its port can use your providers and
change them, so run it on a network you trust. Sign-in and API keys come back
in [#21](https://github.com/cubicecho/llm-router/issues/21).

With Docker:

```bash
docker compose up --wait     # http://localhost:3000, with its own Postgres
```

Each release is published as `ghcr.io/cubicecho/llm-router:<version>` and
`:latest`, and also without the web UI as `:headless-<version>` and
`:headless-latest` (`docker build --target headless .` builds that one locally).
The headless image serves the same API, including `/graphql`, so it can still be
configured; any other path returns a JSON 404.

Then, in the UI:

1. **Providers → Add provider.** Give it a name (`ollama`), its base URL
   **including the version path** (`http://localhost:11434/v1`,
   `https://api.openai.com/v1`) and, if it needs one, an API key.
2. **Workspaces → New workspace.** Switch on the providers it should serve. A
   member serves every model its provider lists unless you choose a subset.
3. Copy the connection details from the workspace page.
4. Optional: **Pools → New pool** to serve one model from several servers, then
   switch the pool on in the workspace.

## Connecting a client

| | |
| --- | --- |
| Base URL | `http://<host>:3000/w/<slug>/v1` for a workspace, `http://<host>:3000/v1` for every enabled provider |
| API key | any value, e.g. `unused`: the router does not check it yet, but most OpenAI SDKs refuse an empty one |
| Model | `<provider>/<model>`, e.g. `ollama/qwen3:32b`, or a pool's name, e.g. `qwen3` |

```bash
curl http://localhost:3000/w/research/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model": "ollama/qwen3:32b", "messages": [{"role": "user", "content": "Hello"}]}'
```

```python
from openai import OpenAI

client = OpenAI(base_url="http://localhost:3000/w/research/v1", api_key="unused")
client.chat.completions.create(model="ollama/qwen3:32b", messages=[{"role": "user", "content": "Hello"}])
```

## Endpoints

| Path | Does |
| --- | --- |
| `GET /healthz` | `{ ok, version }` |
| `GET /v1/models`, `GET /v1/models/<id>` | every enabled pool, then the models of every enabled provider |
| `POST /v1/<anything>` | forwards a JSON request to the provider named in `model`, or to one target of the pool it names |
| `/w/<slug>/v1/...` | the same, limited to one workspace's members, their allowed models and its pools |
| `GET /props?model=<id>`, `GET /w/<slug>/props?model=<id>` | forwards to the `/props` of the provider that serves `<provider>/<model>`, for llama.cpp's served window |
| `POST /graphql` | the GraphQL API the UI uses: providers, workspaces, pools and their links, model listings, pool load, `routerStatus`, `usageReport` and `resetUsage` |

Any `POST` with a JSON body that carries a `model` is routed: `chat/completions`,
`completions`, `embeddings`, `responses` and whatever else the provider
supports. Streams (SSE) pass straight through.

## Pools

A pool is one model id, its name, served by several **targets**: each a
provider and the model's id at that provider. Pools are global; the plain `/v1`
serves every enabled one, and a workspace serves the ones it lists, whether or
not their providers are its members. A pool suits several self-hosted servers
(vLLM, llama.cpp, Ollama, SGLang) running the same weights.

- **Strategy** places a request no sticky key decides: `least-busy` (fewest
  requests in flight, the default), `round-robin` or `random`.
- **Affinity** `sticky` (the default) keeps requests that share a key on the same
  target, so its prefix cache is reused. The key is the `X-Session-Id` header,
  else `prompt_cache_key`, else `user`, else the conversation's opening (its
  system messages and first user message), so a growing chat keeps its key.
  Targets are ranked per key by rendezvous hashing: a target leaving moves only
  its own keys.
- **Bounded load** (`maxLoadFactor`, off unless set) lets a sticky request skip
  its own target when that target runs more than the factor times the pool's
  average load, and take the next in its key's ranking. `1.25` is a good start.
- A target whose provider is disabled is skipped; a pool with none left answers
  503 and is left out of `/models`. In-flight counts live in memory and start
  at zero on a restart. Usage is counted under the target that answered.

## Usage

The router counts the requests a provider answered and the tokens it reported
for them, in and out: per provider, per model, per workspace, per pool and per
day. The Providers and Workspaces pages show each one's totals, a provider's,
a workspace's or a pool's page breaks them down by model and by day, and the
`usageReport` query on `/graphql` returns the same numbers, each named by its
id beside its name. Each answered request is a row in
Postgres.

- **Per workspace** is what went through that workspace's endpoint
  (`/w/<slug>/v1`). A request to the plain `/v1` counts for its provider and
  for no workspace. Renaming a workspace keeps its counts; deleting it leaves
  them with the providers that answered.
- **Per pool** is what asked for that pool by name, under the target that
  answered each request. Deleting a pool leaves its counts with the providers.
- **Per day** is the router's own calendar day, in its time zone. The last
  90 days are listed one by one; the totals are all-time.
- **Settings → Reset usage** (the `resetUsage` mutation) sets every count back to
  zero. Deleting a provider drops its counts.

The numbers are the provider's own (`usage` in its response). A request whose
answer carries no usage is counted with no tokens, and a provider's error
response is not counted.

## Configuration

Providers, workspaces and pools live in Postgres and are managed from the web
UI. Everything else is an environment variable, read at start:

| Environment variable | Does |
| --- | --- |
| `DATABASE_URL` | where Postgres is; required |
| `DB_CONNECT_TIMEOUT_MS` | how long the start waits for Postgres (default 60000) |
| `DATA_DIR` | where a 1.x router's files are, to import (default `./data`) |
| `PORT`, `HOST` | the port (default 3000) and interface (default all) |
| `RESPONSE_TIMEOUT_MS` | how long a provider may take to start answering (default 600000) |
| `ALLOWED_ORIGINS` | extra browser origins allowed to call `/v1`, separated by commas |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS`, `HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS` | idle-connection timeouts, see `.env.example` |
| `MDNS_ADVERTISE` | `true` announces `/v1` on the local network (default `false`); see below |
| `MDNS_DISCOVER` | `true` offers providers other hosts announce under **Add provider** (default `false`); see below |

### Being found on the network

With `MDNS_ADVERTISE=true`, the router announces its `/v1` over mDNS as an
`_llm._tcp` service named `LLM Router on <hostname>`, marked as serving
**models**, through
[`@cubicecho/provider-discovery`](https://github.com/cubicecho/provider-discovery).
Clients on the LAN that browse for it find the base URL without typing it. The
announcement says only where `/v1` is and what kind of API it is: no model list
and no header values. It is off by default, and is skipped when `HOST` binds
loopback only, since nothing on the LAN could reach it then. It stops on
shutdown.

With `MDNS_DISCOVER=true`, the router watches the network for other `_llm._tcp`
providers (another llm-router, agent-router, ai-router, anything announcing
through `@cubicecho/provider-discovery`), skipping its own announcement, and
**Providers → Add provider** offers each as a starting point: picking one fills
in a name, the base URL and the names of the headers it needs, and leaves their
values (and the API key) to you. A provider whose kind is `agents` is offered
like any other, with its kind shown. Nothing is added until you submit the
form: anything on the LAN can announce, so a person decides. What is found is
held in memory and also served to GraphQL clients as `lanDiscovery { enabled
providers { name host baseUrl kind requiredHeaders modelCount } }`. Announcing
and watching are separate switches: being found and trusting what is found are
two decisions.

mDNS uses multicast, which Docker's default bridge network drops. In a
container, run the router with `network_mode: host` (and drop its `ports`) for
the announcement or the watch to reach the LAN.

### Upgrading from 1.x

Start 2.x with `DATABASE_URL` set and the old `DATA_DIR` in place. With an empty
database, it imports `config/` and `usage.json` once, and renames them
`config.imported` and `usage.json.imported`. Those still hold your API keys in
plaintext, so delete them once you have checked the import.

Settings are not imported: the log names each variable to set. **2.0 has no
auth**: the token in `settings.json`, `LLM_ROUTER_TOKEN` and `SECURE_LOCAL_NET`
are not read any more (the log says so when either variable is still set), and
nothing replaces them. Anyone who can reach the port can use and change the
router, so run it on a network you trust until
[#21](https://github.com/cubicecho/llm-router/issues/21) brings sign-in and API
keys.

### Secrets

Provider API keys are stored in plaintext in Postgres. The GraphQL API never returns a key, only whether one
is set (`apiKeySet`), so the UI can replace or remove a key but not show it. **Extra headers
are not treated as secret**: they are returned by the API and shown in the UI,
so put credentials in the API key field.

## Design decisions

- **OpenAI-compatible upstreams only.** The router forwards the request body
  with `model` rewritten to the provider's own id and pipes the response back
  unchanged. It does not translate between API formats, so a provider with a
  different native API is reached through its OpenAI-compatible endpoint.
- **One field is added to a streamed completion.** Providers leave token counts
  out of a stream unless asked, so a `chat/completions` or `completions`
  request with `stream: true` is sent on with
  `stream_options.include_usage: true`, and the stream then ends with one extra
  chunk that has empty `choices` and the `usage`. A request that sets
  `include_usage` itself, either way, is left as it is. A provider that
  refuses the field (a 4xx that names `stream_options` or `include_usage`) is
  sent the request again without it, and the router stops adding it for that
  provider until the provider's URL changes or the router restarts; its streams
  are then counted as requests without tokens.
- **llama.cpp's served window is in the listing.** llama.cpp lists the window
  a model was trained with (`meta.n_ctx_train`) but serves it in the one it
  was started with, often far smaller. For a provider whose listing looks like
  llama.cpp's (`owned_by: "llamacpp"` or a `meta.n_ctx_train`), the router asks
  `/props?model=<id>` for each running model when it caches the listing and
  lists `default_generation_settings.n_ctx` as `context_length`, so a client
  sizes its requests without a probe of its own. A llama.cpp router's model
  that is not loaded is not asked, since asking could load it. `/props` itself
  is forwarded too, for clients that ask it; a pool's is not answered, since
  its targets can each serve a different window.
- **A miss under an API path is a JSON 404.** `/graphql`, `/v1`, `/w/...`,
  `/props` and `/healthz` never fall back to the web UI, so a client probing
  an API path is not handed `index.html` with a 200.
- **Usage is read, not computed.** The router copies the counts out of the
  response as it passes and never tokenizes anything, so it adds no delay and
  the numbers match the provider's bill. A non-streamed response over 8 MB is
  forwarded without being read.
- **Model ids are `<provider>/<model>`,** split at the first `/`. Provider
  names cannot contain a `/`; upstream ids can. The prefix makes every id
  unique and tells the router where to send a request without a lookup table.
  Responses are not rewritten, so the `model` in a response is the provider's
  own id.
- **A pool's name has no `/`,** so it can never be a provider's model id, and
  the router places a pool request itself rather than leaving the choice to
  the client. Failover to another target is not done yet: a target that fails
  answers with its own error.
- **Workspaces choose, they do not configure.** A workspace is a set of
  providers and, per provider, an optional allowlist of models. Keys and URLs
  belong to the provider.
- **No auth yet.** `/graphql` and every `/v1` are open to anyone who can reach
  the port; only the origin guard refuses a browser page from another site
  (DNS rebinding). A workspace limits what a client is offered, not what it may
  reach. Sign-in and API keys come in
  [#21](https://github.com/cubicecho/llm-router/issues/21).
- **A provider that cannot be listed is skipped,** not fatal: `/models` answers
  with what the others list, and the failure is logged and shown in the UI.
  Listings are cached for a minute.
- **Timeouts bound the wait for a response to start,** not its length
  (`responseTimeoutMs`, default ten minutes), so long streams are not cut off.
  A client that disconnects cancels the upstream request.
- **Errors under `/v1` use OpenAI's envelope** (`model_not_found` 404, an
  unreachable provider 502, a timeout 504), so client SDKs report them as
  they would the real API's. A provider's own error responses pass through.
- **Flat JSON files instead of a database,** as in mcp-router: the config is
  small, hand-editable and easy to back up.

Not in this version: multipart endpoints (audio, files), failover between a
pool's targets, per-workspace keys, native non-OpenAI APIs, cost.

## Development

```bash
npm run check     # biome + tsc
npm test          # server tests, then the UI stories in Chromium
npm run storybook
```

`AGENTS.md` has the layout and the repo-specific rules.

## License

[MIT](LICENSE)
