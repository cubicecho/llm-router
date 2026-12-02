# Coding standards ledger

Findings from the `coding-standards` skill's refactor workflow. This file lives at
`.agents/coding-standards-todos.md`. IDs are stable — don't renumber when items are removed.
`(unverified)` marks items inferred from docs or naming rather than confirmed in code.
Nothing here is implemented until approved.

Baseline (2026-10-12, `main` at `daa64f4`): `npm run check` clean; `npm test` green, 24 files
and 203 tests. One earlier run failed when Chromium closed mid-run on
`app/src/routes/index.stories.tsx`; the rerun passed, so it is treated as a one-off.

## Summary

| Prefix | Kind |
|---|---|
| `R` | Refactor: same behavior, better shape |
| `F` | Feature: new behavior |
| `T` | Test work |
| `D` | Comment or doc that no longer matches the code |
| `B` | Bug, or near copies that behave differently |
| `A` | Public API change; needs a decision |

| ID | Kind | What it does | Buys | Needs | Status |
|---|---|---|---|---|---|
| R1 | Refactor [reuse] | Replaces the provider and workspace halves of the config store, which are the same code twice, with one file-backed collection used for both. | M1; a third config kind costs nothing | — | done |
| A1 | API change | Gives the workspace slug its own schema name in `shared` instead of borrowing the provider-name schema; importers of the old name for slugs change. | M2; one name per concept | — | done |
| R2 | Refactor [consistency] | Moves the "which auth is in force" resolver out of the auth middleware file into `config/`, so config no longer imports from auth. | M3; removes a folder cycle | T1 | done |
| R3 | Refactor [consistency] | Moves the helper that recognises Express's own client errors into `core/`, so the gateway no longer imports from the admin API. | M3 | — | done |
| R13 | Refactor [pattern] | Gives the app's usage scope a `kind` field and one lookup hook, replacing three copies of the lookup and an `'in'` check. | M4 | — | done |
| R14 | Refactor [simplify] | Has the app's auth module own `lock`, `unlock` and a test reset, instead of callers assembling them from primitives. | M5 | — | done |
| R15 | Refactor [consistency] | Moves each single-domain helper in `app/src/lib` into its domain folder and renames `lib/toast.ts` for what it holds. | M6; P21 | — | done |
| R4 | Refactor [consistency] | Moves the four time-unit constants from the wire file to a `consts.ts` in `shared`, still exported from the package. | P16 | — | done |
| R5 | Refactor [reuse] | Names the "left out keeps it, empty clears it" rule once, replacing four inline ternaries in the provider and workspace PATCH handlers. | one place for the PATCH rule | — | done |
| R6 | Refactor [consistency] | Builds the `/w/<slug>/v1` path from one shared function instead of four separate spellings across server and app. | P14; a path change is one edit | — | done |
| R7 | Refactor [readability] | Splits the 70-line proxy function into named steps (target URL, usage tap, send) without changing a byte it forwards. | the most-changed gateway file reads top-down | T2 | done |
| R8 | Refactor [readability] | Rewrites the usage sums so they need no type assertions and no placeholder map key. | P17 | — | done |
| R9 | Refactor [readability] | Removes the reassigned `let`s in the model-listing fetch and the settings load by extracting the part that computes each value. | P10 | T6 | done |
| R10 | Refactor [sweep] | Names the inline and negated conditions across the server (about 14 places). | P1, P20 | T1, T5 | done |
| R11 | Refactor [sweep] | Names the repeated literals across the server: the fallback version, the settings file name, the duplicated 500 message and OpenAI codes, content types. | P16 | — | done |
| R12 | Refactor [sweep] | Brings every doc block to one voice and one tag form, and documents the module members and props that have none, in server and app. | P4, P19 | — | done |
| R16 | Refactor [reuse] | Makes one delete-with-confirm button per entity, used by both the list page and the detail page. | the warning copy lives once | — | done |
| R17 | Refactor [reuse] | Makes one immediate Enabled switch for the provider and workspace detail pages. | removes a copy | — | done |
| R18 | Refactor [reuse] | Pulls the server-error state, footer and unsaved-changes rule shared by the three form dialogs into one place. | about 15 lines per dialog; the rule cannot be forgotten | — | done |
| R19 | Refactor [reuse] | Replaces the two copies of list-page dialog state with one small hook. | removes a copy | — | done |
| R20 | Refactor [reuse] | Makes one enabled/disabled badge in place of three hand-written ones. | removes copies | — | done |
| R21 | Refactor [sweep] | Names the "toast the API error" handler once in place of 11 identical inline lambdas. | P7 | — | done |
| R22 | Refactor [reuse] | Makes a page-body layout and a row list from the class strings repeated on all five pages and four lists. | spacing changes are one edit | — | done |
| R23 | Refactor [reuse] | Works out why a model listing failed in one function instead of three places. | removes copies | — | done |
| R24 | Refactor [reuse] | Shares one "non-blank lines of a text" helper between the origins field and the headers field. | removes a copy | — | done |
| R25 | Refactor [sweep] | Names the repeated literals in the app: toast variant, API paths rebuilt in ten functions, content type, retry count. | P16, P22 | — | done |
| R26 | Refactor [sweep] | Names the inline and negated conditions across the app (about 10 places). | P1, P20 | — | done |
| R27 | Refactor [sweep] | Adds return types to the 19 exported query hooks and four story helpers. | P18 | — | done |
| R28 | Refactor [readability] | Removes five type assertions in the app by narrowing or typing the value at its source. | P17 | — | done |
| R30 | Refactor [consistency] | Names a provider the same way in the edit dialog title and toasts as in rows and buttons. | P25; "Edit Ollama" opens "Edit Ollama" | — | done |
| R31 | Refactor [consistency] | Gives the three components with inline prop types a named props interface like the rest. | one convention | — | done |
| R32 | Refactor [consistency] | Puts the token form on the same form hook as every other form. | one convention | — | done |
| R33 | Refactor [consistency] | Has the status card use the shared loading/error/data component the card below it already uses. | one convention | — | done |
| R35 | Refactor [simplify] | Stops the settings form remounting whenever a refetch brings changed data (unverified that typing is lost). | no discarded typing | — | dropped: the form only remounts when the stored settings change, which is when it should |
| R36 | Refactor [pattern] | Models "refresh a provider's models" as a refetch rather than a mutation, and narrows what it invalidates. | a GET reads as a query | — | done |
| T1 | Test [pin] | Adds unit tests for the auth decisions: environment overrides, token comparison, loopback origins, an allowed origin, and the no-token 401. | protects R2, R10 | — | done |
| T2 | Test [pin] | Adds tests for body routing, stream-usage injection and the proxy branches no test reaches (dot segments, query string, client abort, empty body, broken stream, header filtering). | protects R7 | — | done |
| T3 | Test [pin] | Adds unit tests for building the global and workspace scopes and the model allowlist. | protects the routing rule | — | done |
| T4 | Test [pin] | Adds unit tests for URL joining and the header timeout. | protects R7, R9 | — | done |
| T5 | Test [pin] | Adds tests for all eight environment readers, which have none. | protects R10 | — | done |
| T6 | Test [pin] | Adds tests for model-list cache expiry and error-body truncation. | protects R9 | — | done |
| T7 | Test [pin] | Adds table tests for the app's pure helpers, or removes the app's unit-test project, which today runs zero tests. | a decision either way | — | open |
| T8 | Test [consistency] | Isolates environment variables with `vi.stubEnv` in the app test, which today deletes them from the live process and never restores them. | no cross-file leakage | — | done |
| T9 | Test [reuse] | Makes one server test helper for the temp data directory and the owner-only file check, replacing three setups and two copies of the mode check. | one idiom | — | open |
| T10 | Test [reuse] | Adds local helpers in the app test for creating a workspace, reading model ids and counting listing calls (16 repeats). | shorter tests | — | open |
| T11 | Test [reuse] | Adds a provider-file path helper and a workspace fixture in the config store test (11 repeats). | shorter tests | — | open |
| T12 | Test [consistency] | Uses the shared status names in server tests in place of about 40 numeric literals. | a status rename shows in one place | — | open |
| T13 | Test [readability] | Asserts the error code and detail for a validation failure instead of the message text. | wording can change freely | — | open |
| T14 | Test [readability] | Leaves usage arithmetic to the usage store test and has the app test check only the wiring. | a shape change breaks one file | — | open |
| T15 | Test [readability] | Moves the day tests into their own file with one `describe` per function. | titles match contents | — | open |
| T16 | Test [readability] | Replaces two `as string` casts on a nullable token with a helper that throws on null. | P17 | — | dropped: 2.0 has no token |
| T17 | Test [sweep] | Builds story route keys from one table instead of redeclaring them per story file under clashing names. | P14, P25 | — | open |
| T18 | Test [sweep] | Shares the story helpers repeated inline: the no-horizontal-scroll check (8), the frame decorator (4), the unreachable-listing fixture (5 files). | removes copies | — | open |
| T19 | Test [consistency] | Has stories import the labels and defaults they copy today. | P14 | — | open |
| T20 | Test [readability] | Types story fakes as what they stand in for and passes every fixture through its schema. | drift fails the type check | — | open |
| T21 | Test [pin] | Adds the missing dialog story states: unsaved-changes confirm and loading (unverified). | covers the shared dialog rule before R18 | — | open |
| D1 | Docs | Corrects five stale or misplaced comments in the app, such as the usage hook saying it answers providers only. | docs match the code | — | done |
| B1 | Bug | Makes a 2xx answer that is not JSON raise the app's "Unexpected response" error instead of a raw `SyntaxError`. | P3; a proxy's HTML page gets a readable error | — | done |
| B2 | Bug | Disables a member switch while its save is pending, so two quick toggles cannot each send a stale member map (unverified). | no lost member edit | — | done |
| B3 | Bug | Makes the connect card re-render when the stored token changes; today it reads the token once per render with no subscription. | snippets show the current token | — | done |
| B4 | Bug | Logs a provider stream that breaks mid-body; today the warning is never printed, because the response closing marks the client as gone before the error is handled. | a broken upstream shows in the log | T2 | done |
| A2 | API change | Decides whether a switch that saves immediately is allowed, against the rule that every edit is an explicit form; three switches do it. | one rule | — | open |
| R29 | Refactor [readability] · low value | Builds four small values (request headers, snippet lines, parsed key-value pairs, a story list) without mutation. | P8 | — | open |
| R34 | Refactor [consistency] · low value | Settles one naming scheme for query results, mutation results and handlers in the routes. | P25 | — | open |
| R37 | Refactor [readability] · low value | Tidies small server spots: a `for`/`push` that is a filter-map, a one-letter callback name, a model mapping written twice. | P13 | — | open |
| T22 | Test [readability] · low value | Splits three tests whose titles join two behaviours with "and", and renames a one-letter parameter. | one behaviour per test | — | open |
| F1 | Feature | Adds the pool to the shared contract: its config schema, its strategy and affinity vocabularies, a workspace's `pools` list, and the `/api` request and response types. | M7, M9 | — | done |
| F2 | Feature | Stores pools in `config/pools/<name>.json` as a third config collection, watched and reloaded like the others. | M7 | F1 | done |
| F3 | Feature | Adds the balancer: drops targets of disabled providers, ranks by sticky key with optional bounded load, otherwise round-robin, least-busy or random; counts in-flight requests per target. | M10 | F1 | done |
| F4 | Feature | Routes a model id without `/` to a pool through the balancer, gives endpoint scopes their pools, lists pools in `/v1/models`, and frees the in-flight slot when the answer ends or the client leaves. | M8, M9, M10 | F2, F3 | done |
| F5 | Feature | Adds `/api/pools` (list, get, create, patch, delete, live in-flight counts), lets a workspace PATCH set `pools`, and prunes a deleted provider from pools and a deleted pool from workspaces. | M7, M9, M11 | F2, F4 | done |
| F6 | Feature | Adds the app's Pools pages (list, detail with targets, strategy, affinity and bounded load, live in-flight counts) and pool assignment on the workspace page, with stories. | M7, M9 | F5 | done |
| D2 | Docs | Describes pools in `AGENTS.md`'s "easy to get wrong" list, the README and `.agents/domain-model.md`. | keeps docs true | F4, F5 | done |
| F7 | Feature · later | Retries the next target of a pool when one refuses the connection or answers 429/5xx before anything reached the client. | resilience | F4 | deferred |

Status is `open`, `approved`, `declined` or `done`.

## Model

The model itself (purpose, flow, actors, lifecycles, invariants, glossary) is in
`.agents/domain-model.md`. This section keeps only the changes to it.

### Model changes

#### M1 — introduce: a config collection

As-is: the config store loads, saves, deletes and tracks stray files for providers, then
does all of it again for workspaces, differing only in the key field, folder and schema.
To-be: one collection of "one JSON file per entry, named by its key", instantiated twice.
Why it is simpler: about 120 lines become one definition, and the two cannot drift.
Status: proposed. Implemented by R1.

#### M2 — split: slug from provider name

As-is: `providerNameSchema` validates workspace slugs too, and its length default is
documented as "provider name or workspace slug". To-be: a slug schema with its own name
(the rule may stay shared underneath). Why it is simpler: the code says "slug" where it
means slug. Status: proposed. Implemented by A1.

#### M3 — invert: two imports that point the wrong way

As-is: `config/store.ts` imports `effectiveAuth` from `auth/middleware.ts` while auth imports
`config/env.ts`; `gateway/openai-error.ts` imports `exposedClientError` from
`api/error-middleware.ts`. To-be: effective auth lives in `config/`, the Express client-error
helper in `core/`. Why it is simpler: folders depend one way. Status: proposed.
Implemented by R2, R3.

#### M4 — merge: one usage scope in the app

As-is: a keyless union told apart with `'provider' in scope`, and the lookup written three
times. To-be: `{ kind, id }` and one `useScopeUsage`. Status: proposed. Implemented by R13.

#### M5 — move: lock and unlock into the app's auth module

As-is: callers pair `setToken`/`clearToken`/`requireAuth` themselves, and the story mock
sets then clears a token only to lower a flag. To-be: `lock()`, `unlock(token)`,
`resetAuth()`. Status: proposed. Implemented by R14.

#### M6 — move: app helpers to their domain

As-is: `app/src/lib` is grouped by kind while components are grouped by domain. To-be: `lib`
holds only cross-domain code. Status: proposed. Implemented by R15.

#### M7 — introduce: a pool

As-is: a client names one provider's model; spreading load over several servers means the
client chooses. To-be: a pool is a named, global set of targets (a provider and its model
id), called by its name, with a strategy, an affinity and an optional bounded load. Why it
is simpler: one name for "this model, wherever it runs", and the choice moves to the
router. Status: approved 2026-10-28. Implemented by F1, F2.

#### M8 — extend: routed model id

As-is: every id is `<provider>/<model>`. To-be: an id with no `/` names a pool; provider ids
always hold one, so the two never collide. Status: approved. Implemented by F4.

#### M9 — extend: endpoint scope carries pools

As-is: a scope is a list of members. To-be: it also lists pools: every enabled pool for the
global endpoint, the ones on a workspace's `pools` list for a workspace. A pool is
self-contained: its targets need not be members of the workspace. Status: approved.
Implemented by F1, F4, F5.

#### M10 — introduce: the balancer

As-is: none. To-be: the gateway's in-memory picker. It drops targets whose provider is
disabled; with sticky affinity and a key (`prompt_cache_key`, `user`, `X-Session-Id`, else
a hash of the system prompt and first user message) it ranks targets by rendezvous hash and
takes the first not over `maxLoadFactor` × the average in-flight load (when set); otherwise
it uses the pool's strategy. It counts in-flight requests per target. Status: approved.
Implemented by F3, F4.

#### M11 — extend: deletes prune pools

As-is: deleting a provider prunes workspace members. To-be: it also removes the provider's
targets from every pool, and deleting a pool removes it from every workspace's `pools`.
Usage is unchanged: a pooled request counts under the provider and model that served it.
Status: approved. Implemented by F5.

## Conventions

- Missing lookups and failures: throw an `HttpError` from the factories in `core/errors.ts`
  with a teaching message; `/api` and `/v1` each render it in their own envelope.
- Events/signals: `ConfigStore` emits `change` with the new state.
- Shared helpers live in: `server/src/core/`; the contract in `shared/src/`.
- Test helpers live in: none yet on the server (T9); `app/src/storybook/` for stories.
- Tests sit in `__tests__/` beside the source (5 of 5 on the server). Dependencies are
  injected (`createApp({ store, fetch, catalog })`); there is no `vi.mock`.
- Generated files: `app/src/routeTree.gen.ts` → `npx vite build` in `app/`.
- Vendored cubeui (`app/src/components/ui/`, `app/src/components/*.tsx`, the listed
  `app/src/lib` files) is never edited; no item here touches it.
- Tunables in `<CONCEPT>_DEFAULTS` groups in `defaults.ts`; negated logic checks written
  `=== false`.

## Refactoring

### R1 [reuse] — extract a config collection for providers and workspaces

**File:** `server/src/config/store.ts:178-195`, `222-239`, `265-277`, `324-405` `loadProviders`
and `loadWorkspaces` are the same function over a different folder, schema and key field
(`name` vs `slug`); so are `saveProvider`/`saveWorkspace`, `deleteProvider`/`deleteWorkspace`,
`providerFile`/`workspaceFile` and the two stray-file maps. Target: a
`ConfigCollection<T>` in `config/` built from `{ dir, schema, keyOf }` with `load`, `save`,
`delete`; `ConfigStore` keeps its public methods and delegates. Also names the
`'.json'` extension and the `(f) =>` callback. Implements: M1. Covered by
`config/__tests__/store.test.ts`.

### R2 [consistency] — move `effectiveAuth` and `AuthConfig` to `config/`

**File:** `server/src/auth/middleware.ts:25-33`, imported at `config/store.ts:15`,
`http/app.ts:7`, `api/routes/system.ts:10`. Implements: M3. Needs: T1.

### R3 [consistency] — move `exposedClientError` to `core/errors.ts`

**File:** `server/src/api/error-middleware.ts:19-24`, imported by
`gateway/openai-error.ts:3`. Implements: M3.

### R4 [consistency] — unit constants to `shared/src/consts.ts`

**File:** `shared/src/wire.ts:37-43` `MS_PER_SECOND`, `MS_PER_MINUTE`, `SECONDS_PER_MINUTE`,
`SECONDS_PER_HOUR` are facts, not wire shapes. Re-exported from the package index, so no
importer changes.

### R5 [reuse] — name the keep-or-clear PATCH rule

**File:** `server/src/api/routes/providers.ts` (displayName, description, apiKey in the PATCH
handler), `workspaces.ts` (description). Four copies of
`update.x === undefined ? existing.x : update.x || undefined`. Target: a `keptOrCleared`
helper beside the routes, carrying the comment once.

### R6 [consistency] — one workspace base path

**File:** `server/src/api/routes/workspaces.ts` (`workspacePath`), `server/src/http/app.ts`
(the `'/w/:slug/v1'` mount), `app/src/lib/endpoint.ts`, `app/src/components/domain/workspace/workspace-dialog.tsx:103`.
Target: one function in `shared`. Adds a shared export.

### R7 [readability] — split `proxyToProvider` into named steps

**File:** `server/src/gateway/proxy.ts` (`proxyToProvider`, `responseHeader`). One function
validates the path, routes the body, builds the URL, wires the abort, sends, forwards the
head, taps the body and records usage. Target: `upstreamTarget(call, req)`,
`usageTap(reader)` and a `responseHeader` that returns from a lookup, not a reassigned
`let`. Bytes forwarded are unchanged. Needs: T2.

### R8 [readability] — usage sums without assertions

**File:** `server/src/usage/store.ts` (`sumUsage`, `modelsOf`). `sumUsage` routes through a
`Map` keyed `''` and ends in `as TokenUsage`; `modelsOf` asserts a non-empty tuple. Target:
a reduce over a named zero, and `groupBy` returning non-empty groups by type.

### R9 [readability] — no reassigned `let`

**File:** `server/src/gateway/models.ts` (`fetchModels`: `let response; let text`),
`server/src/config/store.ts:297-298` (`let settings; let dirty`). Extract the step that
computes each. Needs: T6.

### R10 [sweep] — apply P1/P20 across the server

**Hits:** about 14, in `index.ts:39-47`, `core/version.ts:17`, `config/env.ts:51,56,122`,
`config/store.ts:307`, `http/app.ts` (workspace guard), `auth/middleware.ts` (origin pass,
token check, `!authDisabledByEnv`), `gateway/proxy.ts` (`routeBody`, `withStreamUsage`),
`gateway/models.ts` (cache hit), `gateway/naming.ts`. Needs: T1, T5.

### R11 [sweep] — apply P16 across the server

**Hits:** `'0.0.0'` twice (`core/version.ts:17,19`); `'settings.json'` at
`config/store.ts:167,296` and `'config/settings.json'` at `index.ts:47`; `'Internal server
error'` named in `api/error-middleware.ts` and bare in `gateway/openai-error.ts`;
`'invalid_request'` twice in `openai-error.ts`; `'application/json'` in `proxy.ts` and
`provider-headers.ts`; the loopback host names and `'sha256'` in `auth/middleware.ts`.

### R12 [sweep] — apply P4/P19 across server and app

**Hits:** summaries in two voices on the server ("Build/Send/Merge" in `http/app.ts`,
`openai-error.ts`, `config/store.ts` vs "Builds/Reads/Lists" elsewhere); floating
file-level blocks in `shared/src/config.ts`, `api.ts`, `app/src/lib/auth.ts:3-7`,
`defaults.ts:1`; three app components documented with `@param props.*` while the rest are
summary-only (`token-form.tsx`, `app-layout.tsx`, `__root.tsx`); undocumented module
members and prop members (`__root.tsx:21,27-28`, `settings.tsx:25`, `connect-card.tsx:16-20`,
`usage-card.tsx:34`, `FORM_ID` in three dialogs, `main.tsx:10,28`, dialog `open`/`onOpenChange`).

### R13 [pattern] — discriminated usage scope and one lookup

**File:** `app/src/components/domain/usage/usage-card.tsx:15,46-65,82`,
`provider-usage-text.tsx`, `workspace-usage-text.tsx`. Implements: M4.

### R14 [simplify] — auth owns lock and unlock

**File:** `app/src/lib/auth.ts`, `app/src/routes/__root.tsx:42-45,75-78`,
`app/src/storybook/mock-api.ts:121-123`. Implements: M5.

### R15 [consistency] — `lib/` by domain

**File:** `app/src/lib/{provider-label,usage,connect-snippets,endpoint,key-value,toast}.ts`.
Each moves to its `components/domain/<concept>` folder; `toast.ts` is renamed for
`apiErrorMessage`. `storybook/providers.tsx` (React providers) collides with the domain word.
Implements: M6.

### R16 [reuse] — delete buttons

**File:** `routes/index.tsx:98-111`, `providers.$name.tsx:48-56,90-101`,
`workspaces.tsx:97-110`, `workspaces_.$slug.tsx:38-46,80-91`. Target: `DeleteProviderButton`,
`DeleteWorkspaceButton` taking `onDeleted`.

### R17 [reuse] — enabled switch

**File:** `providers.$name.tsx:141-160`, `workspaces_.$slug.tsx:95-115`. Depends on A2.

### R18 [reuse] — form dialog scaffolding

**File:** `provider-dialog.tsx`, `workspace-dialog.tsx`, `member-models-dialog.tsx`. Target:
`useServerError()` and a `FormDialogFooter` with named slots (P23). Submit stays on the
default variant.

### R19 [reuse] — `useEntityDialog`

**File:** `routes/index.tsx:31,128-135`, `workspaces.tsx:28,122-129`, `members-card.tsx:110-117`.

### R20 [reuse] — `EnabledBadge`

**File:** `routes/index.tsx:82-86`, `workspaces.tsx:81-85`, `members-card.tsx:85`.

### R21 [sweep] — `toastApiError`

**Hits:** 11, in `index` 1, `providers.$name` 3, `settings` 3, `workspaces` 1,
`workspaces_.$slug` 2, `members-card` 1.

### R22 [reuse] — `PageBody` and `RowList`

**File:** all five routes; `index:68,72`, `workspaces:65,69`, `models-card:61,63`,
`usage-card:95-110`. Check cubeui for an equivalent first.

### R23 [reuse] — `listingFailure`

**File:** `provider-model-count.tsx:27-41`, `member-models-dialog.tsx:40`.

### R24 [reuse] — `nonBlankLines`

**File:** `routes/settings.tsx:38-43`, `lib/key-value.ts:41-44`.

### R25 [sweep] — apply P16/P22 across the app

**Hits:** toast variant `'positive'` about 14; `/api/providers/${encodeURIComponent(name)}`
in five functions and the workspace equivalent in five (`lib/api.ts`); the `'GET'` default
twice (`api.ts:86,127`); `'?refresh=true'` (`api.ts:239`); content type (`api.ts:82`,
`mock-api.ts:74`); `'T00:00:00'` (`usage.ts:49`); retry count `2` (`main.tsx:22`).

### R26 [sweep] — apply P1/P20 across the app

**Hits:** `main.tsx:15-19,22`, `__root.tsx:69-72`, `connect-card.tsx:50,60-61`, `index.tsx:63`,
`workspaces.tsx:60`, `key-value.ts:23,44`, `usage-card.tsx:117`, `settings.tsx:85`,
`auth.ts:54`, `api.ts:126`.

### R27 [sweep] — apply P18 across the app

**Hits:** 19 hooks in `lib/queries.ts`; `storybook/providers.tsx:30,40`, `aMonthOfUsage`,
`shown`.

### R28 [readability] — remove type assertions

**File:** `settings.tsx:52`, `member-models-dialog.tsx:43`, `storybook/providers.tsx:83-84`,
`__root.stories.tsx:93`, `test-setup.ts:10`.

### R30 [consistency] — one provider label

**File:** `provider-dialog.tsx:87`, toasts in the provider routes. `providerLabel` wins: rows
and buttons already use it.

### R31 [consistency] — named props interfaces

**File:** `token-form.tsx:13`, `members-card.tsx:40`, `settings.tsx:46`. Named `XxxProps`
wins (every other component).

### R32 [consistency] — `TokenForm` on `useAppForm`

**File:** `token-form.tsx:36-41`.

### R33 [consistency] — status card on `QueryState`

**File:** `routes/settings.tsx:146-181`.

### R35 [simplify] — settings form remount (unverified)

**File:** `routes/settings.tsx:190` `key={JSON.stringify(settings.data)}`.

### R36 [pattern] — refresh as a refetch

**File:** `lib/queries.ts` (`useRefreshProviderModels`).

---

## Tests

### T1 [pin] — auth decisions

**File:** new `server/src/auth/__tests__/middleware.test.ts`. `effectiveAuth` with
`SECURE_LOCAL_NET` and `LLM_ROUTER_TOKEN`, `tokensEqual`, `isLoopbackOrigin`, an allowed
non-loopback origin, the enabled-but-no-token 401. Before R2, R10.

### T2 [pin] — body routing and proxy branches

**File:** new `server/src/gateway/__tests__/proxy.test.ts`. `routeBody`, `withStreamUsage`
(client already set `include_usage`), dot-segment refusal, query-string forwarding, client
abort, null body, a stream that breaks, unforwarded headers. Before R7.

### T3 [pin] — endpoint scope

**File:** new `server/src/gateway/__tests__/endpoint-scope.test.ts`.

### T4 [pin] — `upstreamUrl` and `fetchWithin`

**File:** new `server/src/gateway/__tests__/upstream-fetch.test.ts`.

### T5 [pin] — environment readers

**File:** new `server/src/config/__tests__/env.test.ts`. All eight exports take `env`.

### T6 [pin] — catalog expiry and truncation

**File:** new `server/src/gateway/__tests__/models.test.ts`.

### T7 [pin] — app pure helpers, or drop the project

**File:** `app/vitest.config.ts`, `app/src/test-setup.ts`. No `*.test.ts(x)` exists under
`app/src`. Candidates: `linesToRecord`, `malformedLines`, `recordToLines`, the snippet
builders, `apiErrorMessage`, `dayLabel`, `send`.

### T8 [consistency] — env isolation

**File:** `server/src/http/__tests__/app.test.ts:103-104` vs
`config/__tests__/store.test.ts:21-22,28`. `vi.stubEnv`/`vi.unstubAllEnvs` wins.

### T9 [reuse] — data-dir and owner-only helpers

**File:** `app.test.ts:107,120`, `config/__tests__/store.test.ts:23,30,46-47`,
`usage/__tests__/store.test.ts:8-9,33,39`. The mode literal stays a literal: it is the
independent pin for a security property.

### T10 [reuse] — helpers in `app.test.ts`

**File:** `app.test.ts` `addWorkspace` (7), `modelIds` (4), `listingCalls` (2),
`UNREACHABLE_BASE_URL` (3).

### T11 [reuse] — helpers in the config store test

**File:** `config/__tests__/store.test.ts` `providerFile(name)` (9), `TEST_WORKSPACE` (2).

### T12 [consistency] — `HttpStatus` in tests

**File:** `app.test.ts`, about 40 literals. OpenAI error words stay literals: they are the
external contract.

### T13 [readability] — message text

**File:** `app.test.ts:182`.

### T14 [readability] — one layer per behaviour

**File:** `app.test.ts:408-517` vs `usage/__tests__/store.test.ts`.

### T15 [readability] — `day.test.ts`

**File:** `usage/__tests__/store.test.ts:14-23`.

### T16 [readability] — `requireToken`

**File:** `app.test.ts:110`, `config/__tests__/store.test.ts:41`.

### T17 [sweep] — story route keys

**Hits:** `'GET /api/providers/ollama/models'` 5, `'PATCH /api/workspaces/research'` 4,
`'GET /api/usage'` 3, `'GET /api/status'` 3; `STATUS`/`STATUS_ROUTE` and
`HOSTED_LISTING`/`MODELS_ROUTE` name the same routes; `UPDATE_ROUTE` names four.

### T18 [sweep] — story helpers

**Hits:** no-overflow check 8, `max-w-3xl p-6` decorator 4 files, skipped-listing fixture 5
files, `shown()` vs inline `checkVisibility` 2, bare `'anthropic/claude-opus-5-5'`.

### T19 [consistency] — stories import app constants

**File:** `usage-card.stories.tsx:14`, `__root.stories.tsx:9`, `settings.stories.tsx:13-14`,
`provider-dialog.stories.tsx:10`.

### T20 [readability] — typed fakes and fixtures

**File:** `models-card.stories.tsx:7`, `storybook/mock-api.ts:36`, `app-layout.stories.tsx:11`,
`storybook/fixtures.ts:122,145,161,184`.

### T21 [pin] — missing dialog states (unverified)

**File:** the three dialog story files.

---

## Features

Pools (M7–M11). Branch `feat/model-pools`. Each item ships with its own tests.

### F1 — pool contract in `shared/`
`shared/src/config.ts`: `poolNameSchema` (the provider-name rule), `PoolStrategy` and
`PoolAffinity` as `as const` vocabularies, `poolTargetSchema` `{ provider, model }`,
`poolConfigSchema` (`.loose()`), `workspaceConfigSchema.pools: string[]` (default `[]`).
`shared/src/api.ts`: create/update pool requests, pool status response. Bounds for
`maxLoadFactor` in `defaults.ts`.

### F2 — pools in the config store
`server/src/config/store.ts`: a third `ConfigCollection` over `pools/`; `getPools`,
`getPool`, `savePool`, `deletePool`; `ConfigState.pools`.

### F3 — the balancer
`server/src/gateway/balancer.ts`: `PoolBalancer` with `acquire(pool, key) → lease` and
`lease.release()`; strategies from a lookup table (P24); rendezvous hashing; bounded load;
`affinityKey(body, headers)`. Tunables (prefix bytes hashed) in `GATEWAY_DEFAULTS`.

### F4 — routing to pools
`endpoint-scope.ts`: `pools` on `EndpointScope`. `proxy.ts`: `routeBody` resolves a pool id
through the balancer; the lease is released in `proxyToProvider`'s `finally` and on an
early throw. `models.ts`/`routes.ts`: pools listed as models (`owned_by` the pool).

### F5 — admin API for pools
`server/src/api/routes/pools.ts`, wired in `api/router.ts`. Provider DELETE prunes targets,
pool DELETE prunes workspaces, workspace PATCH validates `pools` names.

### F6 — the app
`app/src/routes/pools.tsx`, `pools_.$name.tsx`, `components/domain/pool/`, queries and API
calls, workspace page pool picker, nav entry, stories. Regenerate `routeTree.gen.ts`.

### F7 — failover (deferred)
Not part of this round.

## Docs

### D2 — document pools
`AGENTS.md` easy-to-get-wrong entries, `README.md` design notes, `.agents/domain-model.md`
(glossary: Pool, Target, Balancer, Affinity, Bounded load; lifecycle; invariants).

### D1 — stale and misplaced comments in the app

**File:** `lib/queries.ts:41-45` (`useUsage` says providers only; workspaces are answered
too), `usage-text.tsx:5`, `provider-dialog.tsx:55` (comment sits above the wrong line),
`lib/api.ts:315` (`@returns` on one delete and not the other two), `test-setup.ts:16-18`.

---

## Bugs

### B4 — a provider stream that breaks mid-body is never logged

**File:** `server/src/gateway/proxy.ts` (the `pipeline` catch). `pipeline` destroys `res` on the
stream error, `res.on('close')` fires with `writableFinished === false` and aborts
`clientGone` before the catch runs, so the "stream … broke" warning is always suppressed.
Intended: the warning is printed unless the client really went away first. Found while
writing T2, which pins the cut connection and the count but not the log line.

### B1 — non-JSON 2xx throws a raw `SyntaxError`

**File:** `app/src/lib/api.ts:125`. Intended: the "Unexpected response from …" error.

### B2 — member switch can send a stale map (unverified)

**File:** `members-card.tsx:100-104`. No `disabled={update.isPending}`; a workspace PATCH
replaces `members` whole.

### B3 — connect card reads the token without subscribing

**File:** `connect-card.tsx:47`.

---

## API changes (need a decision)

### A1 — a slug schema of its own

**File:** `shared/src/config.ts:14,84`, `server/src/api/routes/workspaces.ts`
(`requireValidSlug`). `shared` is consumed only inside this repo, so no semver impact
outside it. Implements: M2.

### A2 — immediate-save switches

**File:** `providers.$name.tsx:145-158`, `workspaces_.$slug.tsx:99-113`,
`members-card.tsx:100-104`. Either exempt switches (then they disable while pending and
toast on success, which fixes B2) or move them into forms.

---

## Low value

### R29 [readability] — build values without mutation

**File:** `api.ts:76-83`, `connect-snippets.ts:23-28`, `key-value.ts:20-29`,
`__root.stories.tsx:14-18`.

### R34 [consistency] — query, mutation and handler names

**File:** the five routes.

### R37 [readability] — small server spots

**File:** `gateway/endpoint-scope.ts` (`workspaceScope` loop), `config/store.ts:327,359`
(`(f) =>`, folded into R1 if approved), `api/routes/providers.ts` (model mapping repeats
`listMemberModels`).

### T22 [readability] — "and" titles

**File:** `app.test.ts:179,213,372`; `config/__tests__/store.test.ts:92`.
