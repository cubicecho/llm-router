import {
  type LanDiscovery,
  lanDiscoverySchema,
  type ModelsResponse,
  modelsResponseSchema,
  type PoolLoad,
  type PoolStatus,
  type PoolUsage,
  type ProviderStatus,
  type ProviderUsage,
  poolLoadSchema,
  poolStatusSchema,
  providerStatusSchema,
  type RouterStatus,
  routerStatusSchema,
  type TargetLoad,
  type UsageResponse,
  usageResponseSchema,
  type WorkspaceStatus,
  type WorkspaceUsage,
  workspaceStatusSchema,
} from '@llm-router/shared';
import { poolEnumsOf } from '@/lib/api';
import type { ApiRoutes } from './mock-api.ts';

// Each builder returns what the app reads (a ProviderStatus, a WorkspaceStatus), parsed through the shared schema for
// its shape. The `…Row` helpers and `appRoutes` turn those into GraphQL `data`, which the mock runs through the real
// schema, so a story's server cannot answer with something the real one would not.

/**
 * Builds a local provider that needs no key.
 *
 * @param [overrides] - Any part of the provider to replace.
 * @returns The provider, parsed through the shared schema.
 */
export function localProvider(overrides: Partial<ProviderStatus> = {}): ProviderStatus {
  return providerStatusSchema.parse({
    name: 'ollama',
    displayName: 'Ollama',
    description: 'Models on the workstation.',
    enabled: true,
    baseUrl: 'http://localhost:11434/v1',
    headers: {},
    apiKeySet: false,
    ...overrides,
  });
}

/**
 * Builds a hosted provider with a stored key and one extra header.
 *
 * @param [overrides] - Any part of the provider to replace.
 * @returns The provider, parsed through the shared schema.
 */
export function hostedProvider(overrides: Partial<ProviderStatus> = {}): ProviderStatus {
  return providerStatusSchema.parse({
    name: 'openrouter',
    enabled: true,
    baseUrl: 'https://openrouter.ai/api/v1',
    headers: { 'X-Title': 'llm-router' },
    apiKeySet: true,
    ...overrides,
  });
}

/**
 * Builds a model listing.
 *
 * @param provider - The provider every model belongs to.
 * @param upstreamIds - The models' ids at the provider.
 * @param [skipped] - The providers that could not be listed.
 * @returns The listing, parsed through the shared schema.
 */
export function models(
  provider: string,
  upstreamIds: string[],
  skipped: ModelsResponse['skipped'] = [],
): ModelsResponse {
  return modelsResponseSchema.parse({
    models: upstreamIds.map((upstreamId) => ({ id: `${provider}/${upstreamId}`, provider, upstreamId })),
    skipped,
  });
}

/** The models the local provider lists. */
export const LOCAL_MODELS = models('ollama', ['qwen3:32b', 'nomic-embed-text']);

/** The models the hosted provider lists. */
export const HOSTED_MODELS = models('openrouter', ['anthropic/claude-opus-5-5', 'openai/gpt-5']);

/**
 * Builds a workspace with both fixture providers, the hosted one limited to one model.
 *
 * @param [overrides] - Any part of the workspace to replace.
 * @returns The workspace, parsed through the shared schema.
 */
export function workspace(overrides: Partial<WorkspaceStatus> = {}): WorkspaceStatus {
  return workspaceStatusSchema.parse({
    name: 'Research',
    slug: 'research',
    path: '/w/research/v1',
    enabled: true,
    description: 'Models for the research agents.',
    members: {
      ollama: { enabled: true },
      openrouter: { enabled: true, models: ['anthropic/claude-opus-5-5'] },
    },
    ...overrides,
  });
}

/** The models the fixture workspace serves. */
export const WORKSPACE_MODELS = modelsResponseSchema.parse({
  models: [...LOCAL_MODELS.models, ...models('openrouter', ['anthropic/claude-opus-5-5']).models],
  skipped: [],
});

/**
 * Builds a sticky, least-busy pool over the local provider and a second Ollama box, with bounded load on.
 *
 * @param [overrides] - Any part of the pool to replace.
 * @returns The pool, parsed through the shared schema.
 */
export function pool(overrides: Partial<PoolStatus> = {}): PoolStatus {
  return poolStatusSchema.parse({
    name: 'qwen3',
    description: 'Qwen3 32B on both GPU boxes.',
    enabled: true,
    strategy: 'least-busy',
    affinity: 'sticky',
    maxLoadFactor: 1.25,
    targets: [
      { provider: 'ollama', model: 'qwen3:32b' },
      { provider: 'openrouter', model: 'qwen/qwen3-32b' },
    ],
    ...overrides,
  });
}

/**
 * Builds one target's live load: available, idle, and never asked since the router started.
 *
 * @param provider - The target's provider.
 * @param model - The model's id at the provider.
 * @param [overrides] - Any part of the load to replace.
 * @returns The load.
 */
export function targetLoad(provider: string, model: string, overrides: Partial<TargetLoad> = {}): TargetLoad {
  return {
    provider,
    model,
    inFlight: 0,
    available: true,
    unavailableReason: null,
    lastCheckedAt: null,
    lastOk: null,
    lastFailureAt: null,
    lastFailure: null,
    ...overrides,
  };
}

/** The fixture pool's live load: three requests on the first target, none on the second. */
export const POOL_LOAD: PoolLoad = poolLoadSchema.parse({
  targets: [
    targetLoad('ollama', 'qwen3:32b', { inFlight: 3, lastCheckedAt: '2026-10-09T12:00:00.000Z', lastOk: true }),
    targetLoad('openrouter', 'qwen/qwen3-32b'),
  ],
});

/**
 * Builds the router's status.
 *
 * @param [overrides] - Any part of the status to replace.
 * @returns The status, parsed through the shared schema.
 */
export function routerStatus(overrides: Partial<RouterStatus> = {}): RouterStatus {
  return routerStatusSchema.parse({
    version: '0.1.0',
    uptimeSeconds: 3725,
    providerCount: 2,
    workspaceCount: 1,
    ...overrides,
  });
}

/**
 * Builds what the router found on the network: an open llama.cpp box and an agent host that wants a key and one more
 * header.
 *
 * @param [overrides] - Whether it looks, or what it found.
 * @returns The answer, parsed through the shared schema.
 */
export function lanDiscovery(overrides: Partial<LanDiscovery> = {}): LanDiscovery {
  return lanDiscoverySchema.parse({
    enabled: true,
    providers: [
      {
        name: 'Agents on gpu-box',
        host: 'gpu-box.local',
        baseUrl: 'http://192.168.1.30:4000/v1',
        kind: 'agents',
        requiredHeaders: ['Authorization', 'X-Workspace'],
        modelCount: null,
      },
      {
        name: 'llama.cpp on gpu-box',
        host: 'gpu-box.local',
        baseUrl: 'http://192.168.1.30:8080/v1',
        kind: 'models',
        requiredHeaders: [],
        modelCount: 3,
      },
    ],
    ...overrides,
  });
}

/**
 * Turns what the router found into the answer GraphQL gives, its kinds in constant case.
 *
 * @param discovery - What the app reads.
 * @returns The `lanDiscovery` field's value.
 */
export function lanDiscoveryAnswer(discovery: LanDiscovery) {
  return {
    ...discovery,
    providers: discovery.providers.map((found) => ({ ...found, kind: found.kind.toUpperCase() })),
  };
}

/** What the local provider has been asked for: one busy chat model and one embedding model, over two days. */
export const LOCAL_USAGE: ProviderUsage = {
  providerId: 'provider-ollama',
  provider: 'ollama',
  requests: 42,
  inputTokens: 1_250_300,
  outputTokens: 340_120,
  models: [
    { upstreamId: 'nomic-embed-text', requests: 2, inputTokens: 300, outputTokens: 0 },
    { upstreamId: 'qwen3:32b', requests: 40, inputTokens: 1_250_000, outputTokens: 340_120 },
  ],
  days: [
    { day: '2026-10-09', requests: 30, inputTokens: 1_000_000, outputTokens: 300_000 },
    { day: '2026-10-08', requests: 12, inputTokens: 250_300, outputTokens: 40_120 },
  ],
};

/** What went through the research workspace's endpoint: part of the local provider's chat traffic, on one day. */
export const RESEARCH_USAGE: WorkspaceUsage = {
  workspaceId: 'workspace-research',
  workspace: 'research',
  requests: 12,
  inputTokens: 250_300,
  outputTokens: 40_120,
  models: [
    {
      providerId: 'provider-ollama',
      provider: 'ollama',
      upstreamId: 'qwen3:32b',
      requests: 12,
      inputTokens: 250_300,
      outputTokens: 40_120,
    },
  ],
  days: [{ day: '2026-10-08', requests: 12, inputTokens: 250_300, outputTokens: 40_120 }],
};

/** What named the qwen3 pool: part of the local provider's chat traffic, on one day. */
export const QWEN_POOL_USAGE: PoolUsage = {
  poolId: 'pool-qwen3',
  pool: 'qwen3',
  requests: 8,
  inputTokens: 80_000,
  outputTokens: 12_000,
  models: [
    {
      providerId: 'provider-ollama',
      provider: 'ollama',
      upstreamId: 'qwen3:32b',
      requests: 8,
      inputTokens: 80_000,
      outputTokens: 12_000,
    },
  ],
  days: [{ day: '2026-10-09', requests: 8, inputTokens: 80_000, outputTokens: 12_000 }],
};

/**
 * Builds the usage answer.
 *
 * @param [overrides] - The providers, workspaces or pools to answer with; the local provider, the research workspace
 * and the qwen3 pool when left out.
 * @returns The answer, parsed through the shared schema.
 */
export function usage(overrides: Partial<UsageResponse> = {}): UsageResponse {
  return usageResponseSchema.parse({
    providers: [LOCAL_USAGE],
    workspaces: [RESEARCH_USAGE],
    pools: [QWEN_POOL_USAGE],
    ...overrides,
  });
}

/**
 * The id a fixture provider has.
 *
 * @param name - The provider's name.
 * @returns Its id; the mock's UUID scalar takes any text, so it reads as what it names.
 */
export function providerId(name: string): string {
  return `provider-${name}`;
}

/**
 * The id a fixture workspace has.
 *
 * @param slug - The workspace's slug.
 * @returns Its id.
 */
export function workspaceId(slug: string): string {
  return `workspace-${slug}`;
}

/**
 * The id a fixture pool has.
 *
 * @param name - The pool's name.
 * @returns Its id.
 */
export function poolId(name: string): string {
  return `pool-${name}`;
}

/**
 * Turns a provider into the row GraphQL answers with.
 *
 * @param provider - The provider as the app reads it.
 * @returns The row.
 */
export function providerRow(provider: ProviderStatus) {
  return {
    ...provider,
    id: providerId(provider.name),
    displayName: provider.displayName ?? null,
    description: provider.description ?? null,
  };
}

/**
 * Turns a workspace into the row GraphQL answers with, its members and pools nested.
 *
 * @param workspace - The workspace as the app reads it.
 * @returns The row.
 */
export function workspaceRow(workspace: WorkspaceStatus) {
  return {
    ...workspace,
    id: workspaceId(workspace.slug),
    description: workspace.description ?? null,
    members: Object.entries(workspace.members).map(([name, member]) => ({
      workspaceId: workspaceId(workspace.slug),
      enabled: member.enabled,
      models: member.models ?? null,
      provider: { name },
    })),
    pools: workspace.pools.map((name) => ({ name })),
  };
}

/**
 * Turns a pool into the row GraphQL answers with, its targets nested.
 *
 * @param pool - The pool as the app reads it.
 * @returns The row.
 */
export function poolRow(pool: PoolStatus) {
  return {
    ...pool,
    ...poolEnumsOf(pool),
    id: poolId(pool.name),
    displayName: pool.displayName ?? null,
    description: pool.description ?? null,
    maxLoadFactor: pool.maxLoadFactor ?? null,
    targets: pool.targets.map(({ provider, model }) => ({
      poolId: poolId(pool.name),
      model,
      provider: { name: provider },
    })),
  };
}

/**
 * Turns the usage the app reads into the report GraphQL answers with.
 *
 * @param report - The usage.
 * @returns The `usageReport` field's value.
 */
export function usageReport(report: UsageResponse) {
  return {
    providers: report.providers.map(({ providerId: id, provider, models: byModel, ...summary }) => ({
      ...summary,
      id,
      name: provider,
      models: byModel.map((model) => ({ ...model, providerId: id, provider })),
    })),
    workspaces: report.workspaces.map(({ workspaceId: id, workspace: slug, ...summary }) => ({
      ...summary,
      id,
      name: slug,
    })),
    pools: report.pools.map(({ poolId: id, pool: name, ...summary }) => ({ ...summary, id, name })),
  };
}

/** What a story's server holds: every row and listing the app's reads are answered from. */
export interface FixtureServer {
  status: RouterStatus;
  providers: ProviderStatus[];
  workspaces: WorkspaceStatus[];
  pools: PoolStatus[];
  /** Each provider's listing, by its name. A provider without one answers an error. */
  providerModels: Record<string, ModelsResponse>;
  /** Each workspace's listing, by its slug. */
  workspaceModels: Record<string, ModelsResponse>;
  /** Every pool's load. */
  poolLoad: PoolLoad;
  usage: UsageResponse;
  /** What the router found on the local network. Off and empty unless a story gives it. */
  lanDiscovery: LanDiscovery;
}

/** The variables of an operation that names a row, as a mocked answer is handed them. */
interface ByName {
  body: { name?: string; slug?: string; id?: string };
}

/**
 * Builds the answers of a server with two providers, one workspace and one pool, for a story about a page.
 *
 * @param [overrides] - Any part of what the server holds to replace.
 * @returns The answers to every read the app makes, each from what the server holds; spread it and replace a key to
 * change one operation's answer.
 */
export function appRoutes(overrides: Partial<FixtureServer> = {}): ApiRoutes {
  const server: FixtureServer = {
    status: routerStatus(),
    providers: [localProvider(), hostedProvider()],
    workspaces: [workspace()],
    pools: [pool()],
    providerModels: { ollama: LOCAL_MODELS, openrouter: HOSTED_MODELS },
    workspaceModels: { research: WORKSPACE_MODELS },
    poolLoad: POOL_LOAD,
    usage: usage(),
    lanDiscovery: lanDiscovery({ enabled: false, providers: [] }),
    ...overrides,
  };
  const providerById = ({ body }: ByName) => server.providers.find((row) => providerId(row.name) === body.id);
  const workspaceById = ({ body }: ByName) => server.workspaces.find((row) => workspaceId(row.slug) === body.id);
  const workspaceRows = server.workspaces.map(workspaceRow);
  const poolRows = server.pools.map(poolRow);
  return {
    RouterStatus: { routerStatus: server.status },
    RowIds: {
      providers: server.providers.map(providerRow),
      workspaces: workspaceRows,
      pools: poolRows,
    },
    Providers: { providers: server.providers.map(providerRow) },
    Provider: ({ body }: ByName) => {
      const found = server.providers.find((row) => row.name === body.name);
      return { provider: found === undefined ? null : providerRow(found) };
    },
    ProviderModels: (request: ByName) => ({
      providerModels: server.providerModels[providerById(request)?.name ?? ''] ?? null,
    }),
    Workspaces: {
      workspaces: workspaceRows,
      workspaceMembers: workspaceRows.flatMap((row) => row.members),
      workspacePools: workspaceRows.flatMap((row) => row.pools.map((link) => ({ workspaceId: row.id, pool: link }))),
    },
    Workspace: ({ body }: ByName) => {
      const found = server.workspaces.find((row) => row.slug === body.slug);
      return { workspace: found === undefined ? null : workspaceRow(found) };
    },
    WorkspaceModels: (request: ByName) => ({
      workspaceModels: server.workspaceModels[workspaceById(request)?.slug ?? ''] ?? null,
    }),
    Pools: { pools: poolRows, poolTargets: poolRows.flatMap((row) => row.targets) },
    Pool: ({ body }: ByName) => {
      const found = server.pools.find((row) => row.name === body.name);
      return { pool: found === undefined ? null : poolRow(found) };
    },
    PoolLoad: { poolLoad: server.poolLoad.targets },
    UsageReport: { usageReport: usageReport(server.usage) },
    LanDiscovery: { lanDiscovery: lanDiscoveryAnswer(server.lanDiscovery) },
  };
}
