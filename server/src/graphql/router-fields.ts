// The fields generated CRUD cannot express: a provider's write-only key, the lists a workspace or pool replaces whole,
// the live model listings and pool load, usage, the router's status, and the providers found on the LAN.

import { badInput, notFound } from '@cubicecho/server-kit/graphql';
import { MS_PER_SECOND, workspaceEndpointPath } from '@llm-router/shared';
import { eq, isNotNull } from 'drizzle-orm';
import {
  extendSchema,
  type GraphQLField,
  type GraphQLObjectType,
  type GraphQLSchema,
  isObjectType,
  parse,
} from 'graphql';
import { SERVER_VERSION } from '../core/version.ts';
import type { Transaction } from '../db/client.ts';
import { poolTargets, providers, usage, workspaceMembers, workspacePools, workspaces } from '../db/schema.ts';
import type { ProviderKind } from '../discovery/lan-providers.ts';
import { globalScope, workspaceScope } from '../gateway/endpoint-scope.ts';
import { listScopeModels, type ScopedModel, skippedListing } from '../gateway/models.ts';
import { namespaceModel } from '../gateway/naming.ts';
import { readUsage } from '../usage/summary.ts';
import type { Context } from './context.ts';

const ROUTER_SDL = parse(`
  "The router itself."
  type RouterStatus {
    version: String!
    uptimeSeconds: Int!
    providerCount: Int!
    workspaceCount: Int!
  }
  "A model an endpoint serves."
  type RoutedModel {
    "What a client asks for: <provider>/<model id at the provider>."
    id: String!
    provider: String!
    upstreamId: String!
  }
  "A provider whose listing failed, so it adds nothing."
  type SkippedProvider {
    provider: String!
    error: String!
  }
  "The merged listing of a provider or a workspace."
  type ModelListing {
    models: [RoutedModel!]!
    skipped: [SkippedProvider!]!
  }
  "One target of a pool as it stands now."
  type TargetLoad {
    provider: String!
    model: String!
    "Requests sent to it that have not finished."
    inFlight: Int!
    "False when its provider is disabled, so the pool skips it."
    available: Boolean!
    "Why the pool skips it; null while it is available."
    unavailableReason: String
    "When a request sent to it, through a pool or directly, last got its answer or failed. Null when none has since the router started."
    lastCheckedAt: DateTime
    "Whether that request was answered: false when the provider could not be reached, timed out, answered 5xx or 429, or broke off. Null when none has been sent."
    lastOk: Boolean
    "When a request sent to it last failed, since the router started. A failure does not make the pool skip it."
    lastFailureAt: DateTime
    "Why that request failed."
    lastFailure: String
  }
  "Requests and tokens."
  interface Counts {
    requests: Float!
    inputTokens: Float!
    outputTokens: Float!
  }
  "One day's counts, in the router's own time zone."
  type DayUsage implements Counts { day: String!, requests: Float!, inputTokens: Float!, outputTokens: Float! }
  "One model's counts."
  type ModelUsage implements Counts {
    "The id of the provider that served it."
    providerId: UUID!
    "The name of the provider that served it."
    provider: String!
    upstreamId: String!
    requests: Float!
    inputTokens: Float!
    outputTokens: Float!
  }
  "A provider's, a workspace's or a pool's counts: all-time totals, by model, and by recent day, newest first."
  type UsageSummary implements Counts {
    "The provider's, workspace's or pool's id, which a rename keeps."
    id: UUID!
    "The provider's name, the workspace's slug or the pool's name."
    name: String!
    requests: Float!
    inputTokens: Float!
    outputTokens: Float!
    models: [ModelUsage!]!
    days: [DayUsage!]!
  }
  "Every provider that has been called, every workspace that has been called through, and every pool that has been asked for. A deleted workspace's or pool's counts stay under their provider only."
  type UsageReport {
    providers: [UsageSummary!]!
    workspaces: [UsageSummary!]!
    pools: [UsageSummary!]!
  }
  "Whether a provider found on the local network serves models or agents."
  enum LanProviderKind { MODELS AGENTS }
  "A provider another host on the local network announces. Only offered: anything on the LAN can announce, so a person adds it."
  type LanProvider {
    "Its mDNS instance name, unique on the network, such as LLM Router on nas."
    name: String!
    "The announcing host's mDNS name, such as nas.local."
    host: String!
    "The OpenAI base URL to add it with, version path included."
    baseUrl: String!
    kind: LanProviderKind!
    "Names of the headers it needs, never their values. Empty when none."
    requiredHeaders: [String!]!
    "How many models it lists, or null when it wants a key before listing."
    modelCount: Int
  }
  "What the router has found on the local network."
  type LanDiscovery {
    "Whether it watches the network (MDNS_DISCOVER). Off, providers is empty."
    enabled: Boolean!
    "What other hosts announce now, by name. The router's own announcement is left out."
    providers: [LanProvider!]!
  }
  "One provider's place in a workspace."
  input MemberInput {
    providerId: UUID!
    enabled: Boolean = true
    "The provider's model ids the workspace exposes. Left out, all of them."
    models: [String!]
  }
  "One place a pool can send a request."
  input TargetInput {
    providerId: UUID!
    "The model's id at the provider."
    model: String!
  }

  extend type Provider {
    "Whether an API key is stored. The key itself is never served."
    apiKeySet: Boolean!
  }
  extend type Workspace {
    "The path of its OpenAI base URL, such as /w/team/v1."
    path: String!
  }

  extend type Query {
    "The router's version, uptime and counts."
    routerStatus: RouterStatus!
    "A provider's models, as it lists them now, or the provider under skipped when it cannot be listed. refresh skips the short cache."
    providerModels(id: UUID!, refresh: Boolean = false): ModelListing!
    "The models a workspace serves, from its enabled members. A member that cannot be listed is skipped."
    workspaceModels(id: UUID!): ModelListing!
    "The models the global /v1 serves."
    globalModels: ModelListing!
    "Each of a pool's targets, in order, with its requests in flight."
    poolLoad(id: UUID!): [TargetLoad!]!
    "Request and token counts."
    usageReport: UsageReport!
    "The providers other hosts announce on the local network, to offer under Add provider."
    lanDiscovery: LanDiscovery!
  }

  extend type Mutation {
    "Stores a provider's API key, or removes it when apiKey is null or empty. The key is never served back."
    setProviderApiKey(id: UUID!, apiKey: String): Provider!
    "Replaces a workspace's members with exactly these."
    setWorkspaceMembers(workspaceId: UUID!, members: [MemberInput!]!): Workspace!
    "Replaces the pools a workspace serves with exactly these."
    setWorkspacePools(workspaceId: UUID!, poolIds: [UUID!]!): Workspace!
    "Replaces a pool's targets with exactly these, in this order."
    setPoolTargets(poolId: UUID!, targets: [TargetInput!]!): Pool!
    "Deletes every usage row. Cannot be undone."
    resetUsage: Boolean!
  }
`);

/** A found provider's kind as GraphQL names it. */
const LAN_KIND_TO_GRAPHQL = { models: 'MODELS', agents: 'AGENTS' } as const satisfies Record<ProviderKind, string>;

/**
 * Finds an object type whose fields are about to get resolvers.
 *
 * @param schema - The extended schema.
 * @param name - The type's name.
 * @returns The type.
 * @throws When there is none, which means the SDL and the code disagree.
 */
function objectType(schema: GraphQLSchema, name: string): GraphQLObjectType {
  const type = schema.getType(name);
  if (isObjectType(type) === false) {
    throw new Error(`The schema has no object type "${name}".`);
  }
  return type;
}

/**
 * Finds a field the SDL above declares.
 *
 * @param fields - A type's fields.
 * @param name - The field's name.
 * @returns The field, whose resolver is about to be set.
 * @throws When there is none, which means the SDL and the code disagree.
 */
function field(fields: Record<string, GraphQLField<never, Context>>, name: string): GraphQLField<never, Context> {
  const found = fields[name];
  if (found === undefined) {
    throw new Error(`The schema has no field "${name}".`);
  }
  return found;
}

/**
 * Renders a merged listing for the API, without what each provider said about its models.
 *
 * @param listing - The listing.
 * @returns The models and the skipped providers.
 */
function toListing({ models, skipped }: { models: ScopedModel[]; skipped: { provider: string; error: string }[] }) {
  return { models: models.map(({ id, provider, upstreamId }) => ({ id, provider, upstreamId })), skipped };
}

/**
 * Finds a row by id or refuses with NOT_FOUND.
 *
 * @typeParam T - The row.
 * @param row - The row as read.
 * @param what - What it is, for the message.
 * @returns The row.
 */
function found<T>(row: T | undefined, what: string): T {
  if (row === undefined) {
    throw notFound(`${what} not found`);
  }
  return row;
}

/**
 * Checks that every id names a provider.
 *
 * @param tx - The transaction.
 * @param ids - Provider ids.
 * @throws BAD_USER_INPUT naming the first that does not.
 */
async function assertProvidersExist(tx: Transaction, ids: readonly string[]): Promise<void> {
  const rows = await tx.select({ id: providers.id }).from(providers);
  const known = new Set(rows.map((row) => row.id));
  const unknown = ids.find((id) => known.has(id) === false);
  if (unknown !== undefined) {
    throw badInput(`No provider has the id ${unknown}`);
  }
}

/**
 * Adds the router's own fields to the generated schema.
 *
 * @param schema - The generated schema.
 * @returns The extended schema.
 */
export function applyRouterFields(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, ROUTER_SDL);
  const query = objectType(extended, 'Query').getFields();
  const mutation = objectType(extended, 'Mutation').getFields();
  const providerFields = objectType(extended, 'Provider').getFields();
  const workspaceFields = objectType(extended, 'Workspace').getFields();

  field(providerFields, 'apiKeySet').resolve = (provider: { apiKey?: string | null }) => (provider.apiKey ?? '') !== '';
  field(workspaceFields, 'path').resolve = (workspace: { slug: string }) => workspaceEndpointPath(workspace.slug);

  field(query, 'routerStatus').resolve = async (_root, _args, { db, startedAt }: Context) => {
    const [providerCount, workspaceCount] = await Promise.all([db.$count(providers), db.$count(workspaces)]);
    return {
      version: SERVER_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAt.getTime()) / MS_PER_SECOND),
      providerCount,
      workspaceCount,
    };
  };
  field(query, 'lanDiscovery').resolve = (_root, _args, { lanProviders }: Context) => ({
    enabled: lanProviders.enabled,
    providers: lanProviders.list().map((found) => ({ ...found, kind: LAN_KIND_TO_GRAPHQL[found.kind] })),
  });
  field(query, 'providerModels').resolve = async (
    _root,
    args: { id: string; refresh: boolean },
    { db, catalog }: Context,
  ) => {
    const provider = found(await db.query.providers.findFirst({ where: { id: args.id } }), 'Provider');
    if (args.refresh) {
      catalog.forget(provider.id);
    }
    try {
      const listed = await catalog.list(provider);
      const models = listed.map((model) => ({
        id: namespaceModel(provider.name, model.id),
        provider: provider.name,
        upstreamId: model.id,
      }));
      return { models, skipped: [] };
    } catch (error) {
      // As a workspace's listing does: the provider is named under `skipped` with why, which an error would mask.
      return { models: [], skipped: [skippedListing(provider.name, error)] };
    }
  };
  field(query, 'workspaceModels').resolve = async (_root, { id }: { id: string }, { db, catalog }: Context) => {
    const { slug } = found(await db.query.workspaces.findFirst({ where: { id } }), 'Workspace');
    const scope = found(await workspaceScope(db, { slug }), 'Workspace');
    return toListing(await listScopeModels(scope, catalog));
  };
  field(query, 'globalModels').resolve = async (_root, _args, { db, catalog }: Context) =>
    toListing(await listScopeModels(await globalScope(db), catalog));
  field(query, 'poolLoad').resolve = async (_root, { id }: { id: string }, { db, balancer }: Context) => {
    const pool = await db.query.pools.findFirst({
      where: { id },
      with: { targets: { orderBy: { position: 'asc', id: 'asc' }, with: { provider: true } } },
    });
    return found(pool, 'Pool').targets.map(({ provider, model }) => {
      const health = balancer.healthOf(provider.id, model);
      return {
        provider: provider.name,
        model,
        inFlight: balancer.inFlightTo(provider.id, model),
        available: provider.enabled,
        unavailableReason: provider.enabled ? null : `Provider "${provider.name}" is disabled`,
        lastCheckedAt: health?.lastCheckedAt ?? null,
        lastOk: health?.lastOk ?? null,
        lastFailureAt: health?.lastFailureAt ?? null,
        lastFailure: health?.lastFailure ?? null,
      };
    });
  };
  field(query, 'usageReport').resolve = async (_root, _args, { db }: Context) => {
    const report = await readUsage(db);
    return {
      providers: report.providers.map(({ providerId, provider, models, ...rest }) => ({
        id: providerId,
        name: provider,
        models: models.map((model) => ({ providerId, provider, ...model })),
        ...rest,
      })),
      workspaces: report.workspaces.map(({ workspaceId, workspace, ...rest }) => ({
        id: workspaceId,
        name: workspace,
        ...rest,
      })),
      pools: report.pools.map(({ poolId, pool, ...rest }) => ({ id: poolId, name: pool, ...rest })),
    };
  };

  field(mutation, 'setProviderApiKey').resolve = async (
    _root,
    args: { id: string; apiKey?: string | null },
    { db }: Context,
  ) => {
    const apiKey = args.apiKey === undefined || args.apiKey === '' ? null : args.apiKey;
    const [row] = await db
      .update(providers)
      .set({ apiKey, updatedAt: new Date() })
      .where(eq(providers.id, args.id))
      .returning();
    return found(row, 'Provider');
  };
  field(mutation, 'setWorkspaceMembers').resolve = async (
    _root,
    args: { workspaceId: string; members: { providerId: string; enabled?: boolean; models?: string[] | null }[] },
    { db }: Context,
  ) => {
    const { workspaceId } = args;
    return db.transaction(async (tx) => {
      const workspace = found(await tx.query.workspaces.findFirst({ where: { id: workspaceId } }), 'Workspace');
      await assertProvidersExist(
        tx,
        args.members.map((member) => member.providerId),
      );
      await tx.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, workspaceId));
      if (args.members.length > 0) {
        const rows = args.members.map(({ providerId, enabled, models }) => ({
          workspaceId,
          providerId,
          enabled: enabled ?? true,
          models: models ?? null,
        }));
        await tx.insert(workspaceMembers).values(rows);
      }
      return workspace;
    });
  };
  field(mutation, 'setWorkspacePools').resolve = async (
    _root,
    { workspaceId, poolIds }: { workspaceId: string; poolIds: string[] },
    { db }: Context,
  ) =>
    db.transaction(async (tx) => {
      const workspace = found(await tx.query.workspaces.findFirst({ where: { id: workspaceId } }), 'Workspace');
      const known = new Set((await tx.query.pools.findMany({ columns: { id: true } })).map((pool) => pool.id));
      const unknown = poolIds.find((id) => known.has(id) === false);
      if (unknown !== undefined) {
        throw badInput(`No pool has the id ${unknown}`);
      }
      await tx.delete(workspacePools).where(eq(workspacePools.workspaceId, workspaceId));
      const unique = [...new Set(poolIds)];
      if (unique.length > 0) {
        await tx.insert(workspacePools).values(unique.map((poolId) => ({ workspaceId, poolId })));
      }
      return workspace;
    });
  field(mutation, 'setPoolTargets').resolve = async (
    _root,
    { poolId, targets }: { poolId: string; targets: { providerId: string; model: string }[] },
    { db }: Context,
  ) =>
    db.transaction(async (tx) => {
      const pool = found(await tx.query.pools.findFirst({ where: { id: poolId } }), 'Pool');
      await assertProvidersExist(
        tx,
        targets.map((target) => target.providerId),
      );
      if (targets.some((target) => target.model === '')) {
        throw badInput('A target needs the model id at its provider');
      }
      await tx.delete(poolTargets).where(eq(poolTargets.poolId, poolId));
      if (targets.length > 0) {
        await tx.insert(poolTargets).values(targets.map((target, position) => ({ poolId, ...target, position })));
      }
      return pool;
    });
  field(mutation, 'resetUsage').resolve = async (_root, _args, { db }: Context) => {
    await db.delete(usage).where(isNotNull(usage.id));
    return true;
  };
  return extended;
}
