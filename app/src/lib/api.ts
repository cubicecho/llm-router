import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import {
  apiErrorSchema,
  type CreatePoolRequest,
  type CreateProviderRequest,
  type CreateWorkspaceRequest,
  ErrorCode,
  HttpStatus,
  type LanDiscovery,
  type LanProviderKind as LanProviderKindValue,
  lanDiscoverySchema,
  type ModelsResponse,
  modelsResponseSchema,
  PoolAffinity as PoolAffinityValue,
  type PoolLoad,
  type PoolStatus,
  PoolStrategy as PoolStrategyValue,
  type ProviderStatus,
  poolLoadSchema,
  poolStatusSchema,
  providerStatusSchema,
  type RouterStatus,
  slugify,
  type UpdatePoolRequest,
  type UpdateProviderRequest,
  type UpdateWorkspaceRequest,
  type UsageResponse,
  usageResponseSchema,
  type WorkspaceStatus,
  workspaceStatusSchema,
} from '@llm-router/shared';
import { type DocumentNode, print } from 'graphql';
import { graphql } from '@/__generated__/gql';
import {
  LanProviderKind,
  type MemberInput,
  type PoolFieldsFragment,
  type PoolRowFieldsFragment,
  PoolsAffinityEnum,
  PoolsStrategyEnum,
  type ProviderFieldsFragment,
  type TargetInput,
  type UpdatePoolInput,
  type UpdateProviderInput,
  type UpdateWorkspaceInput,
  type WorkspaceFieldsFragment,
  type WorkspaceRowFieldsFragment,
} from '@/__generated__/graphql';
import { PAGE_DEFAULTS } from './defaults.ts';

// The UI's one client: every read and write goes through /graphql with a typed document, and reaches the components
// in the shapes of `@llm-router/shared`. Routes name providers and pools by name and workspaces by slug; the ids the
// mutations take are looked up by those.

/** The content type of every body the app sends and the router answers with. */
export const JSON_CONTENT_TYPE = 'application/json';
/** Where the UI sends its GraphQL operations; Vite proxies it to the server in development. */
export const GRAPHQL_ENDPOINT = '/graphql';

/** A failed request: the HTTP status, and the server's code and detail when it sent them. */
export class ApiRequestError extends Error {
  /** HTTP status of the answer. A refused GraphQL operation answers 200 and carries its reason in `code`. */
  readonly status: number;
  /** Undefined when the answer said no code (a proxy's own error page, a masked GraphQL error). */
  readonly code?: ErrorCode;
  /** The longer explanation, when the server sent one. */
  readonly detail?: string;

  /**
   * Builds the error from a failed answer.
   *
   * @param status - HTTP status of the answer.
   * @param message - What the server said, or the status text when it said nothing.
   * @param [reason] - The server's `code` and `detail`; omit when it sent neither.
   */
  constructor(status: number, message: string, reason: { code?: ErrorCode; detail?: string } = {}) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = reason.code;
    this.detail = reason.detail;
  }
}

/** The codes of a request the caller got wrong, which asking again will not fix. */
const CALLER_ERROR_CODES: ReadonlySet<string> = new Set([
  ErrorCode.BadUserInput,
  ErrorCode.Unauthenticated,
  ErrorCode.Forbidden,
  ErrorCode.NotFound,
  ErrorCode.Conflict,
]);

/**
 * Whether a failure is one a retry would only repeat.
 *
 * @param error - What a request threw.
 * @returns true for a 4xx answer, or an error coded as the caller's mistake.
 */
export function isCallerError(error: unknown): boolean {
  if (error instanceof ApiRequestError === false) {
    return false;
  }
  const isClientStatus = error.status >= HttpStatus.BadRequest && error.status < HttpStatus.InternalServerError;
  return isClientStatus || (error.code !== undefined && CALLER_ERROR_CODES.has(error.code));
}

/** The `code` values the UI knows, for reading one out of an answer. */
const KNOWN_CODES: ReadonlyMap<string, ErrorCode> = new Map(Object.values(ErrorCode).map((code) => [code, code]));

/**
 * Reads an error code the server sent.
 *
 * @param value - The answer's `code` or `extensions.code`.
 * @returns The code, or undefined when it is not one the UI knows.
 */
function codeOf(value: unknown): ErrorCode | undefined {
  return typeof value === 'string' ? KNOWN_CODES.get(value) : undefined;
}

/**
 * Builds the error of a row a route names that is not there.
 *
 * @param what - What the row is: "Provider", "Workspace", "Pool".
 * @param name - The name or slug asked for.
 * @returns The error, coded NOT_FOUND so it is not retried.
 */
function notFoundError(what: string, name: string): ApiRequestError {
  return new ApiRequestError(HttpStatus.NotFound, `${what} "${name}" not found`, { code: ErrorCode.NotFound });
}

/**
 * Posts a body to /graphql and hands back the response once it is known to have succeeded.
 *
 * @param body - The JSON body: the query, its variables and its operation's name.
 * @returns The 2xx response, body unread. Throws `ApiRequestError` on any other status.
 */
async function send(body: unknown): Promise<Response> {
  const headers = { 'Content-Type': JSON_CONTENT_TYPE };
  const response = await fetch(GRAPHQL_ENDPOINT, { method: 'POST', headers, body: JSON.stringify(body) });

  const requestFailed = response.ok === false;
  if (requestFailed) {
    const envelope = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
    const statusMessage = response.statusText || `Request failed (${response.status})`;
    throw new ApiRequestError(response.status, envelope.data?.error || statusMessage, {
      code: envelope.data?.code,
      detail: envelope.data?.detail,
    });
  }
  return response;
}

/** One error of a GraphQL answer, as far as the UI reads it. */
interface GraphQLErrorBody {
  message: string;
  extensions?: { code?: unknown; detail?: unknown };
}

/** A GraphQL answer. */
interface GraphQLAnswer<TResult> {
  data?: TResult | null;
  errors?: GraphQLErrorBody[];
}

/**
 * Finds the name of the one operation a document holds.
 *
 * @param document - A document from codegen.
 * @returns Its operation's name; sent beside the query so logs and the story mocks can tell operations apart.
 */
function operationNameOf(document: DocumentNode): string | undefined {
  const operation = document.definitions.find((definition) => definition.kind === 'OperationDefinition');
  return operation?.kind === 'OperationDefinition' ? operation.name?.value : undefined;
}

/**
 * Sends one GraphQL operation, typed by its document.
 *
 * @typeParam TResult - What the operation answers.
 * @typeParam TVariables - What it takes.
 * @param document - The operation, from codegen.
 * @param variables - Its variables.
 * @returns The answer's `data`.
 *
 * @remarks
 * Throws `ApiRequestError` with the first error's message, `extensions.code` and `extensions.detail`. A 2xx answer
 * that is not JSON, such as a proxy's HTML page, or that holds neither data nor errors, throws an `Error` naming the
 * operation.
 */
async function request<TResult, TVariables>(
  document: TypedDocumentNode<TResult, TVariables>,
  variables: TVariables,
): Promise<TResult> {
  const operationName = operationNameOf(document);
  const response = await send({ query: print(document), variables, operationName });
  const unexpectedResponse = (cause?: unknown) =>
    new Error(`Unexpected response from ${operationName ?? GRAPHQL_ENDPOINT}`, { cause });
  const answer: GraphQLAnswer<TResult> = await response.json().catch((cause: unknown) => {
    throw unexpectedResponse(cause);
  });
  const [first] = answer.errors ?? [];
  if (first !== undefined) {
    const code = codeOf(first.extensions?.code);
    const detail = typeof first.extensions?.detail === 'string' ? first.extensions.detail : undefined;
    throw new ApiRequestError(response.status, first.message, { code, detail });
  }
  if (answer.data === undefined || answer.data === null) {
    throw unexpectedResponse();
  }
  return answer.data;
}

/**
 * Drops an object's nulls, so a nullable column reads as the absent field the shared schemas expect.
 *
 * @param row - A row as GraphQL answered it.
 * @returns The row without its null fields.
 */
function withoutNulls(row: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
}

/**
 * Turns an optional text the forms send empty to clear it into the column's value.
 *
 * @param text - The text as sent; undefined when left out.
 * @returns undefined when left out, null when empty, and the text otherwise.
 */
function textOrNull(text: string | null | undefined): string | null | undefined {
  return text === undefined ? undefined : text || null;
}

/**
 * Tells whether a change sets any column. A field left undefined is left out of the JSON, so the server keeps it.
 *
 * @param change - The columns to set.
 * @returns true when at least one is defined.
 */
function setsAnything(change: object): boolean {
  return Object.values(change).some((value) => value !== undefined);
}

/** A pool's strategy as GraphQL names it, by the shared value. */
const STRATEGY_TO_GRAPHQL = {
  [PoolStrategyValue.RoundRobin]: PoolsStrategyEnum.RoundRobin,
  [PoolStrategyValue.LeastBusy]: PoolsStrategyEnum.LeastBusy,
  [PoolStrategyValue.Random]: PoolsStrategyEnum.Random,
} as const satisfies Record<PoolStrategyValue, PoolsStrategyEnum>;

/** A pool's strategy as the shared shapes spell it, by its GraphQL name. */
const STRATEGY_FROM_GRAPHQL = {
  [PoolsStrategyEnum.RoundRobin]: PoolStrategyValue.RoundRobin,
  [PoolsStrategyEnum.LeastBusy]: PoolStrategyValue.LeastBusy,
  [PoolsStrategyEnum.Random]: PoolStrategyValue.Random,
} as const satisfies Record<PoolsStrategyEnum, PoolStrategyValue>;

/** A pool's affinity as GraphQL names it, by the shared value. */
const AFFINITY_TO_GRAPHQL = {
  [PoolAffinityValue.None]: PoolsAffinityEnum.None,
  [PoolAffinityValue.Sticky]: PoolsAffinityEnum.Sticky,
} as const satisfies Record<PoolAffinityValue, PoolsAffinityEnum>;

/** A pool's affinity as the shared shapes spell it, by its GraphQL name. */
const AFFINITY_FROM_GRAPHQL = {
  [PoolsAffinityEnum.None]: PoolAffinityValue.None,
  [PoolsAffinityEnum.Sticky]: PoolAffinityValue.Sticky,
} as const satisfies Record<PoolsAffinityEnum, PoolAffinityValue>;

/**
 * Names a pool's strategy and affinity as GraphQL does. The story fixtures answer with it too.
 *
 * @param pool - The strategy and affinity as the shared shapes spell them; either may be left out.
 * @returns Both as GraphQL names them, undefined where left out.
 */
export function poolEnumsOf(pool: Pick<UpdatePoolRequest, 'strategy' | 'affinity'>) {
  return {
    strategy: pool.strategy === undefined ? undefined : STRATEGY_TO_GRAPHQL[pool.strategy],
    affinity: pool.affinity === undefined ? undefined : AFFINITY_TO_GRAPHQL[pool.affinity],
  };
}

graphql(`
  fragment ProviderFields on Provider {
    id
    name
    displayName
    description
    enabled
    baseUrl
    headers
    apiKeySet
  }

  fragment WorkspaceRowFields on Workspace {
    id
    name
    slug
    description
    enabled
    path
  }

  fragment WorkspaceFields on Workspace {
    ...WorkspaceRowFields
    members(orderBy: { provider: { name: { direction: asc, priority: 0 } } }) {
      enabled
      models
      provider {
        name
      }
    }
    pools(orderBy: { name: { direction: asc, priority: 0 } }) {
      name
    }
  }

  fragment PoolRowFields on Pool {
    id
    name
    displayName
    description
    enabled
    strategy
    affinity
    maxLoadFactor
  }

  fragment PoolFields on Pool {
    ...PoolRowFields
    targets(orderBy: { position: { direction: asc, priority: 0 } }) {
      model
      provider {
        name
      }
    }
  }

  fragment ModelListingFields on ModelListing {
    models {
      id
      provider
      upstreamId
    }
    skipped {
      provider
      error
    }
  }

  fragment UsageSummaryFields on UsageSummary {
    id
    name
    requests
    inputTokens
    outputTokens
    models {
      providerId
      provider
      upstreamId
      requests
      inputTokens
      outputTokens
    }
    days {
      day
      requests
      inputTokens
      outputTokens
    }
  }
`);

/**
 * Reads a provider row.
 *
 * @param row - The row as GraphQL answered it.
 * @returns The provider, parsed through the shared schema.
 */
function providerStatusOf({ id: _id, ...row }: ProviderFieldsFragment): ProviderStatus {
  return providerStatusSchema.parse(withoutNulls(row));
}

/** A workspace row with its members and pools, read nested or gathered from the lists beside it. */
type WorkspaceRowWithLinks = WorkspaceRowFieldsFragment & Pick<WorkspaceFieldsFragment, 'members' | 'pools'>;

/**
 * Reads a workspace row with its members and pools.
 *
 * @param row - The row as GraphQL answered it.
 * @returns The workspace, its members keyed by provider name and its pools by name, parsed through the shared schema.
 */
function workspaceStatusOf({ id: _id, members, pools, ...row }: WorkspaceRowWithLinks): WorkspaceStatus {
  const membersByName = members.map(({ provider, enabled, models }) => [
    provider.name,
    withoutNulls({ enabled, models }),
  ]);
  return workspaceStatusSchema.parse({
    ...withoutNulls(row),
    members: Object.fromEntries(membersByName),
    pools: pools.map((pool) => pool.name),
  });
}

/** A pool row with its targets in order, read nested or gathered from the list beside it. */
type PoolRowWithTargets = PoolRowFieldsFragment & Pick<PoolFieldsFragment, 'targets'>;

/**
 * Reads a pool row with its targets.
 *
 * @param row - The row as GraphQL answered it.
 * @returns The pool, its targets in order, parsed through the shared schema.
 */
function poolStatusOf({ id: _id, targets, strategy, affinity, ...row }: PoolRowWithTargets): PoolStatus {
  return poolStatusSchema.parse({
    ...withoutNulls(row),
    strategy: STRATEGY_FROM_GRAPHQL[strategy],
    affinity: AFFINITY_FROM_GRAPHQL[affinity],
    targets: targets.map(({ provider, model }) => ({ provider: provider.name, model })),
  });
}

/**
 * Hands back a row a by-name operation answered, or the error of a name no row has.
 *
 * @typeParam T - The row.
 * @param row - The row, null when nothing matched.
 * @param what - What the row is, for the message.
 * @param name - The name or slug asked for.
 * @returns The row.
 */
function found<T>(row: T | null | undefined, what: string, name: string): T {
  if (row === null || row === undefined) {
    throw notFoundError(what, name);
  }
  return row;
}

const RowIdsQueryDocument = graphql(`
  query RowIds($limit: Int) {
    providers(limit: $limit) {
      id
      name
    }
    workspaces(limit: $limit) {
      id
      slug
    }
    pools(limit: $limit) {
      id
      name
    }
  }
`);

/** Every row's id, by the name or slug a route names it by. */
interface RowIds {
  providers: ReadonlyMap<string, string>;
  workspaces: ReadonlyMap<string, string>;
  pools: ReadonlyMap<string, string>;
}

/**
 * Reads the id of every provider, workspace and pool.
 *
 * @returns The ids, by provider name, workspace slug and pool name.
 */
async function rowIds(): Promise<RowIds> {
  const { providers, workspaces, pools } = await request(RowIdsQueryDocument, { limit: PAGE_DEFAULTS.rows });
  return {
    providers: new Map(providers.map((row) => [row.name, row.id])),
    workspaces: new Map(workspaces.map((row) => [row.slug, row.id])),
    pools: new Map(pools.map((row) => [row.name, row.id])),
  };
}

/**
 * Finds the id of a row a route or a list names.
 *
 * @param ids - The ids by name.
 * @param name - The name or slug.
 * @param what - What the row is, for the message: "Provider", "Workspace", "Pool".
 * @returns The id. Throws a NOT_FOUND `ApiRequestError` when no row has that name.
 */
function idOf(ids: ReadonlyMap<string, string>, name: string, what: string): string {
  return found(ids.get(name), what, name);
}

const RouterStatusQueryDocument = graphql(`
  query RouterStatus {
    routerStatus {
      version
      uptimeSeconds
      providerCount
      workspaceCount
    }
  }
`);

/**
 * Reads the router's own status.
 *
 * @returns Version, uptime, and provider and workspace counts.
 */
export async function getStatus(): Promise<RouterStatus> {
  return (await request(RouterStatusQueryDocument, {})).routerStatus;
}

const LanDiscoveryQueryDocument = graphql(`
  query LanDiscovery {
    lanDiscovery {
      enabled
      providers {
        name
        host
        baseUrl
        kind
        requiredHeaders
        modelCount
      }
    }
  }
`);

/** A found provider's kind as the shared shapes spell it, by its GraphQL name. */
const LAN_KIND_FROM_GRAPHQL = {
  [LanProviderKind.Models]: 'models',
  [LanProviderKind.Agents]: 'agents',
} as const satisfies Record<LanProviderKind, LanProviderKindValue>;

/**
 * Reads the providers other hosts announce on the local network, to offer under Add provider.
 *
 * @returns Whether the router looks (`MDNS_DISCOVER`), and what it has found.
 */
export async function getLanDiscovery(): Promise<LanDiscovery> {
  const { lanDiscovery } = await request(LanDiscoveryQueryDocument, {});
  return lanDiscoverySchema.parse({
    enabled: lanDiscovery.enabled,
    providers: lanDiscovery.providers.map((found) => ({ ...found, kind: LAN_KIND_FROM_GRAPHQL[found.kind] })),
  });
}

const ProvidersQueryDocument = graphql(`
  query Providers($limit: Int) {
    providers(limit: $limit, orderBy: { name: { direction: asc, priority: 0 } }) {
      ...ProviderFields
    }
  }
`);

/**
 * Lists every provider.
 *
 * @returns Each provider's config without its key, in name order.
 */
export async function listProviders(): Promise<ProviderStatus[]> {
  const { providers } = await request(ProvidersQueryDocument, { limit: PAGE_DEFAULTS.rows });
  return providers.map(providerStatusOf);
}

const ProviderQueryDocument = graphql(`
  query Provider($name: String!) {
    provider(where: { name: { eq: $name } }) {
      ...ProviderFields
    }
  }
`);

/**
 * Reads one provider's row.
 *
 * @param name - The provider's name.
 * @returns The row. Throws a NOT_FOUND `ApiRequestError` when there is none.
 */
async function providerRow(name: string): Promise<ProviderFieldsFragment> {
  return found((await request(ProviderQueryDocument, { name })).provider, 'Provider', name);
}

/**
 * Reads one provider.
 *
 * @param name - The provider's name.
 * @returns Its config, without its key.
 */
export async function getProvider(name: string): Promise<ProviderStatus> {
  return providerStatusOf(await providerRow(name));
}

const CreateProviderMutationDocument = graphql(`
  mutation CreateProvider($values: CreateProviderInput!) {
    createProvider(values: $values) {
      ...ProviderFields
    }
  }
`);

const SetProviderApiKeyMutationDocument = graphql(`
  mutation SetProviderApiKey($id: UUID!, $apiKey: String) {
    setProviderApiKey(id: $id, apiKey: $apiKey) {
      ...ProviderFields
    }
  }
`);

/**
 * Adds a provider, then stores its key when it has one.
 *
 * @param body - The provider to add.
 * @returns The provider as saved.
 */
export async function createProvider({ apiKey, ...values }: CreateProviderRequest): Promise<ProviderStatus> {
  const { createProvider: created } = await request(CreateProviderMutationDocument, { values });
  const hasKey = apiKey !== undefined && apiKey !== '';
  if (hasKey === false) {
    return providerStatusOf(created);
  }
  const { setProviderApiKey } = await request(SetProviderApiKeyMutationDocument, { id: created.id, apiKey });
  return providerStatusOf(setProviderApiKey);
}

const UpdateProviderMutationDocument = graphql(`
  mutation UpdateProvider($name: String!, $set: UpdateProviderInput!) {
    updateProvider(where: { name: { eq: $name } }, set: $set) {
      ...ProviderFields
    }
  }
`);

/**
 * Changes a provider, then its key when the change names one.
 *
 * @param name - The provider's name.
 * @param body - Only the fields to change; an empty text clears it, and a key left out is kept.
 * @returns The provider after the change.
 */
export async function updateProvider(
  name: string,
  { apiKey, displayName, description, ...rest }: UpdateProviderRequest,
): Promise<ProviderStatus> {
  const set: UpdateProviderInput = {
    ...rest,
    displayName: textOrNull(displayName),
    description: textOrNull(description),
  };
  const updated = setsAnything(set)
    ? found((await request(UpdateProviderMutationDocument, { name, set })).updateProvider, 'Provider', name)
    : await providerRow(name);
  if (apiKey === undefined) {
    return providerStatusOf(updated);
  }
  const { setProviderApiKey } = await request(SetProviderApiKeyMutationDocument, { id: updated.id, apiKey });
  return providerStatusOf(setProviderApiKey);
}

const DeleteProviderMutationDocument = graphql(`
  mutation DeleteProvider($name: String!) {
    deleteProvider(where: { name: { eq: $name } }) {
      id
    }
  }
`);

/**
 * Removes a provider.
 *
 * @param name - The provider's name.
 */
export async function deleteProvider(name: string): Promise<void> {
  found((await request(DeleteProviderMutationDocument, { name })).deleteProvider, 'Provider', name);
}

const ProviderModelsQueryDocument = graphql(`
  query ProviderModels($id: UUID!, $refresh: Boolean) {
    providerModels(id: $id, refresh: $refresh) {
      ...ModelListingFields
    }
  }
`);

/**
 * Lists a provider's models.
 *
 * @param name - The provider's name.
 * @param [options.refresh] - Ask the provider again, past the router's cached listing.
 * @returns The models, or the provider under `skipped` when it could not be listed.
 */
export async function getProviderModels(name: string, options: { refresh?: boolean } = {}): Promise<ModelsResponse> {
  const id = idOf((await rowIds()).providers, name, 'Provider');
  const { providerModels } = await request(ProviderModelsQueryDocument, { id, refresh: options.refresh === true });
  return modelsResponseSchema.parse(providerModels);
}

// A list reads the members and pools beside the workspaces rather than inside each: nested, a page of workspaces
// times a page of members each costs more than the server allows one query.
const WorkspacesQueryDocument = graphql(`
  query Workspaces($limit: Int) {
    workspaces(limit: $limit, orderBy: { name: { direction: asc, priority: 0 } }) {
      ...WorkspaceRowFields
    }
    workspaceMembers(limit: $limit, orderBy: { provider: { name: { direction: asc, priority: 0 } } }) {
      workspaceId
      enabled
      models
      provider {
        name
      }
    }
    workspacePools(limit: $limit, orderBy: { pool: { name: { direction: asc, priority: 0 } } }) {
      workspaceId
      pool {
        name
      }
    }
  }
`);

/**
 * Lists every workspace.
 *
 * @returns Each workspace's config and endpoint path, in name order.
 */
export async function listWorkspaces(): Promise<WorkspaceStatus[]> {
  const answer = await request(WorkspacesQueryDocument, { limit: PAGE_DEFAULTS.rows });
  return answer.workspaces.map((row) =>
    workspaceStatusOf({
      ...row,
      members: answer.workspaceMembers.filter((member) => member.workspaceId === row.id),
      pools: answer.workspacePools.filter((link) => link.workspaceId === row.id).map((link) => link.pool),
    }),
  );
}

const WorkspaceQueryDocument = graphql(`
  query Workspace($slug: String!) {
    workspace(where: { slug: { eq: $slug } }) {
      ...WorkspaceFields
    }
  }
`);

/**
 * Reads one workspace's row.
 *
 * @param slug - The workspace's slug.
 * @returns The row. Throws a NOT_FOUND `ApiRequestError` when there is none.
 */
async function workspaceRow(slug: string): Promise<WorkspaceFieldsFragment> {
  return found((await request(WorkspaceQueryDocument, { slug })).workspace, 'Workspace', slug);
}

/**
 * Reads one workspace.
 *
 * @param slug - The workspace's slug.
 * @returns Its config and endpoint path.
 */
export async function getWorkspace(slug: string): Promise<WorkspaceStatus> {
  return workspaceStatusOf(await workspaceRow(slug));
}

const CreateWorkspaceMutationDocument = graphql(`
  mutation CreateWorkspace($values: CreateWorkspaceInput!) {
    createWorkspace(values: $values) {
      ...WorkspaceFields
    }
  }
`);

const SetWorkspaceMembersMutationDocument = graphql(`
  mutation SetWorkspaceMembers($workspaceId: UUID!, $members: [MemberInput!]!) {
    setWorkspaceMembers(workspaceId: $workspaceId, members: $members) {
      ...WorkspaceFields
    }
  }
`);

const SetWorkspacePoolsMutationDocument = graphql(`
  mutation SetWorkspacePools($workspaceId: UUID!, $poolIds: [UUID!]!) {
    setWorkspacePools(workspaceId: $workspaceId, poolIds: $poolIds) {
      ...WorkspaceFields
    }
  }
`);

/**
 * Replaces a workspace's members and pools, each only when the change names it.
 *
 * @param workspace - The workspace as it stands, which is answered when the change names neither.
 * @param links - The members keyed by provider name and the pool names; either left out is kept.
 * @returns The workspace after the change.
 */
async function saveWorkspaceLinks(
  workspace: WorkspaceFieldsFragment,
  { members, pools }: Pick<UpdateWorkspaceRequest, 'members' | 'pools'>,
): Promise<WorkspaceFieldsFragment> {
  const hasNoLinks = members === undefined && pools === undefined;
  if (hasNoLinks) {
    return workspace;
  }
  const ids = await rowIds();
  let saved = workspace;
  if (members !== undefined) {
    const inputs: MemberInput[] = Object.entries(members).map(([name, member]) => ({
      providerId: idOf(ids.providers, name, 'Provider'),
      enabled: member.enabled,
      models: member.models ?? null,
    }));
    const answer = await request(SetWorkspaceMembersMutationDocument, { workspaceId: saved.id, members: inputs });
    saved = answer.setWorkspaceMembers;
  }
  if (pools !== undefined) {
    const poolIds = pools.map((name) => idOf(ids.pools, name, 'Pool'));
    saved = (await request(SetWorkspacePoolsMutationDocument, { workspaceId: saved.id, poolIds })).setWorkspacePools;
  }
  return saved;
}

/**
 * Creates a workspace, then sets its members and pools when it is given any.
 *
 * @param body - The workspace to create; its slug is derived from its name when left out.
 * @returns The workspace as saved.
 */
export async function createWorkspace({
  members,
  pools,
  slug,
  description,
  ...rest
}: CreateWorkspaceRequest): Promise<WorkspaceStatus> {
  const values = { ...rest, slug: slug ?? slugify(rest.name), description: textOrNull(description) };
  const { createWorkspace: created } = await request(CreateWorkspaceMutationDocument, { values });
  return workspaceStatusOf(await saveWorkspaceLinks(created, { members, pools }));
}

const UpdateWorkspaceMutationDocument = graphql(`
  mutation UpdateWorkspace($slug: String!, $set: UpdateWorkspaceInput!) {
    updateWorkspace(where: { slug: { eq: $slug } }, set: $set) {
      ...WorkspaceFields
    }
  }
`);

/**
 * Changes a workspace.
 *
 * @param slug - The workspace's slug.
 * @param body - Only the fields to change; an empty description clears it, and a `newSlug` moves its endpoint.
 * @returns The workspace after the change.
 */
export async function updateWorkspace(
  slug: string,
  { members, pools, newSlug, description, ...rest }: UpdateWorkspaceRequest,
): Promise<WorkspaceStatus> {
  const set: UpdateWorkspaceInput = { ...rest, slug: newSlug, description: textOrNull(description) };
  const updated = setsAnything(set)
    ? found((await request(UpdateWorkspaceMutationDocument, { slug, set })).updateWorkspace, 'Workspace', slug)
    : await workspaceRow(slug);
  return workspaceStatusOf(await saveWorkspaceLinks(updated, { members, pools }));
}

const DeleteWorkspaceMutationDocument = graphql(`
  mutation DeleteWorkspace($slug: String!) {
    deleteWorkspace(where: { slug: { eq: $slug } }) {
      id
    }
  }
`);

/**
 * Deletes a workspace.
 *
 * @param slug - The workspace's slug.
 */
export async function deleteWorkspace(slug: string): Promise<void> {
  found((await request(DeleteWorkspaceMutationDocument, { slug })).deleteWorkspace, 'Workspace', slug);
}

const WorkspaceModelsQueryDocument = graphql(`
  query WorkspaceModels($id: UUID!) {
    workspaceModels(id: $id) {
      ...ModelListingFields
    }
  }
`);

/**
 * Lists the models a workspace serves.
 *
 * @param slug - The workspace's slug.
 * @returns The models of its enabled members, and the members that could not be listed.
 */
export async function getWorkspaceModels(slug: string): Promise<ModelsResponse> {
  const id = idOf((await rowIds()).workspaces, slug, 'Workspace');
  return modelsResponseSchema.parse((await request(WorkspaceModelsQueryDocument, { id })).workspaceModels);
}

// As with the workspaces, a list reads the targets beside the pools, which keeps the query within the server's cost.
const PoolsQueryDocument = graphql(`
  query Pools($limit: Int) {
    pools(limit: $limit, orderBy: { name: { direction: asc, priority: 0 } }) {
      ...PoolRowFields
    }
    poolTargets(limit: $limit, orderBy: { position: { direction: asc, priority: 0 } }) {
      poolId
      model
      provider {
        name
      }
    }
  }
`);

/**
 * Lists every pool.
 *
 * @returns Each pool's config, its targets in order, in name order.
 */
export async function listPools(): Promise<PoolStatus[]> {
  const { pools, poolTargets } = await request(PoolsQueryDocument, { limit: PAGE_DEFAULTS.rows });
  return pools.map((row) =>
    poolStatusOf({ ...row, targets: poolTargets.filter((target) => target.poolId === row.id) }),
  );
}

const PoolQueryDocument = graphql(`
  query Pool($name: String!) {
    pool(where: { name: { eq: $name } }) {
      ...PoolFields
    }
  }
`);

/**
 * Reads one pool's row.
 *
 * @param name - The pool's name.
 * @returns The row. Throws a NOT_FOUND `ApiRequestError` when there is none.
 */
async function poolRow(name: string): Promise<PoolFieldsFragment> {
  return found((await request(PoolQueryDocument, { name })).pool, 'Pool', name);
}

/**
 * Reads one pool.
 *
 * @param name - The pool's name.
 * @returns Its config.
 */
export async function getPool(name: string): Promise<PoolStatus> {
  return poolStatusOf(await poolRow(name));
}

const CreatePoolMutationDocument = graphql(`
  mutation CreatePool($values: CreatePoolInput!) {
    createPool(values: $values) {
      ...PoolFields
    }
  }
`);

const SetPoolTargetsMutationDocument = graphql(`
  mutation SetPoolTargets($poolId: UUID!, $targets: [TargetInput!]!) {
    setPoolTargets(poolId: $poolId, targets: $targets) {
      ...PoolFields
    }
  }
`);

/**
 * Replaces a pool's targets when the change names them.
 *
 * @param pool - The pool as it stands, which is answered when the change leaves the targets out.
 * @param targets - The targets in order, by provider name; left out, they are kept.
 * @returns The pool after the change.
 */
async function savePoolTargets(
  pool: PoolFieldsFragment,
  targets: UpdatePoolRequest['targets'],
): Promise<PoolFieldsFragment> {
  if (targets === undefined) {
    return pool;
  }
  const { providers } = await rowIds();
  const inputs: TargetInput[] = targets.map((target) => ({
    providerId: idOf(providers, target.provider, 'Provider'),
    model: target.model,
  }));
  return (await request(SetPoolTargetsMutationDocument, { poolId: pool.id, targets: inputs })).setPoolTargets;
}

/**
 * Creates a pool, then sets its targets when it is given any.
 *
 * @param body - The pool to create.
 * @returns The pool as saved.
 */
export async function createPool({
  targets,
  strategy,
  affinity,
  displayName,
  description,
  ...rest
}: CreatePoolRequest): Promise<PoolStatus> {
  const values = {
    ...rest,
    ...poolEnumsOf({ strategy, affinity }),
    displayName: textOrNull(displayName),
    description: textOrNull(description),
  };
  const { createPool: created } = await request(CreatePoolMutationDocument, { values });
  return poolStatusOf(await savePoolTargets(created, targets));
}

const UpdatePoolMutationDocument = graphql(`
  mutation UpdatePool($name: String!, $set: UpdatePoolInput!) {
    updatePool(where: { name: { eq: $name } }, set: $set) {
      ...PoolFields
    }
  }
`);

/**
 * Changes a pool.
 *
 * @param name - The pool's name.
 * @param body - Only the fields to change; an empty text clears it, and a null `maxLoadFactor` turns bounded load off.
 * @returns The pool after the change.
 */
export async function updatePool(
  name: string,
  { targets, strategy, affinity, displayName, description, ...rest }: UpdatePoolRequest,
): Promise<PoolStatus> {
  const set: UpdatePoolInput = {
    ...rest,
    ...poolEnumsOf({ strategy, affinity }),
    displayName: textOrNull(displayName),
    description: textOrNull(description),
  };
  const updated = setsAnything(set)
    ? found((await request(UpdatePoolMutationDocument, { name, set })).updatePool, 'Pool', name)
    : await poolRow(name);
  return poolStatusOf(await savePoolTargets(updated, targets));
}

const DeletePoolMutationDocument = graphql(`
  mutation DeletePool($name: String!) {
    deletePool(where: { name: { eq: $name } }) {
      id
    }
  }
`);

/**
 * Deletes a pool.
 *
 * @param name - The pool's name.
 */
export async function deletePool(name: string): Promise<void> {
  found((await request(DeletePoolMutationDocument, { name })).deletePool, 'Pool', name);
}

const PoolLoadQueryDocument = graphql(`
  query PoolLoad($id: UUID!) {
    poolLoad(id: $id) {
      provider
      model
      inFlight
      available
      unavailableReason
      lastCheckedAt
      lastOk
      lastFailureAt
      lastFailure
    }
  }
`);

/**
 * Reads each target's live load.
 *
 * @param name - The pool's name.
 * @returns Each target with its requests in flight, whether the pool skips it and why, and how its last request went.
 */
export async function getPoolLoad(name: string): Promise<PoolLoad> {
  const id = idOf((await rowIds()).pools, name, 'Pool');
  return poolLoadSchema.parse({ targets: (await request(PoolLoadQueryDocument, { id })).poolLoad });
}

const UsageReportQueryDocument = graphql(`
  query UsageReport {
    usageReport {
      providers {
        ...UsageSummaryFields
      }
      workspaces {
        ...UsageSummaryFields
      }
      pools {
        ...UsageSummaryFields
      }
    }
  }
`);

/**
 * Reads the request and token counts.
 *
 * @returns Every provider that has been called, every workspace that has been called through and every pool that has
 * been asked for, each with its id, its totals, its models and its recent days.
 */
export async function getUsage(): Promise<UsageResponse> {
  const { usageReport } = await request(UsageReportQueryDocument, {});
  return usageResponseSchema.parse({
    providers: usageReport.providers.map(({ id, name, ...summary }) => ({
      providerId: id,
      provider: name,
      ...summary,
    })),
    workspaces: usageReport.workspaces.map(({ id, name, ...summary }) => ({
      workspaceId: id,
      workspace: name,
      ...summary,
    })),
    pools: usageReport.pools.map(({ id, name, ...summary }) => ({ poolId: id, pool: name, ...summary })),
  });
}

const ResetUsageMutationDocument = graphql(`
  mutation ResetUsage {
    resetUsage
  }
`);

/**
 * Starts every request and token count over.
 */
export async function resetUsage(): Promise<void> {
  await request(ResetUsageMutationDocument, {});
}
