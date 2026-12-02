import type { DB } from '../db/client.ts';
import type { PoolRow, PoolTargetRow, ProviderRow } from '../db/schema.ts';
import type { PoolCandidate } from './balancer.ts';

/** One provider an endpoint routes to. */
export interface ScopeMember {
  provider: ProviderRow;
  /** The provider's own model ids the endpoint exposes; undefined exposes all of them. */
  allowedModels?: readonly string[];
}

/** One pool an endpoint serves, with the targets a request can go to now. */
export interface ScopePool {
  pool: PoolRow;
  /** The pool's targets whose provider is enabled, in the pool's order. */
  candidates: PoolCandidate[];
}

/** The providers and pools one endpoint serves: every enabled one, or a workspace's. */
export interface EndpointScope {
  /** Names the endpoint in logs. */
  label: string;
  /** The workspace's id; left out for the global endpoint. */
  workspaceId?: string;
  members: ScopeMember[];
  pools: ScopePool[];
}

/** A pool as read with its targets, each with its provider. */
type PoolWithTargets = PoolRow & { targets: (PoolTargetRow & { provider: ProviderRow })[] };

/** The joins that read a pool's targets in order, each with its provider. */
const WITH_TARGETS = { targets: { orderBy: { position: 'asc', id: 'asc' }, with: { provider: true } } } as const;

/**
 * Finds the targets of a pool a request can go to.
 *
 * @param poolWithTargets - The pool as read.
 * @returns The pool, and its targets whose provider is enabled, in the pool's order.
 */
function toScopePool({ targets, ...pool }: PoolWithTargets): ScopePool {
  const candidates = targets
    .filter((target) => target.provider.enabled)
    .map(({ provider, model }) => ({ provider, model }));
  return { pool, candidates };
}

/**
 * Reads the scope of the global /v1 endpoint.
 *
 * @param db - Read for the providers and pools.
 * @returns Every enabled provider, with no model filter, and every enabled pool.
 */
export async function globalScope(db: DB): Promise<EndpointScope> {
  const [providers, pools] = await Promise.all([
    db.query.providers.findMany({ where: { enabled: true }, orderBy: { name: 'asc' } }),
    db.query.pools.findMany({ where: { enabled: true }, orderBy: { name: 'asc' }, with: WITH_TARGETS }),
  ]);
  return {
    label: 'the global endpoint',
    members: providers.map((provider) => ({ provider })),
    pools: pools.map(toScopePool),
  };
}

/**
 * Reads the scope of a workspace's /w/<slug>/v1 endpoint.
 *
 * @param db - Read for the workspace.
 * @param wanted - The workspace's slug, and `enabled: true` to leave out one that is disabled.
 * @returns The members that are enabled and whose provider is, each with its model allowlist, and the enabled pools it
 * lists, each in name order. Undefined when there is no such workspace.
 */
export async function workspaceScope(
  db: DB,
  wanted: { slug: string; enabled?: boolean },
): Promise<EndpointScope | undefined> {
  const workspace = await db.query.workspaces.findFirst({
    where: wanted,
    with: {
      members: { where: { enabled: true, provider: { enabled: true } }, with: { provider: true } },
      pools: { where: { enabled: true }, orderBy: { name: 'asc' }, with: WITH_TARGETS },
    },
  });
  if (workspace === undefined) {
    return undefined;
  }
  const members = workspace.members
    .map(({ provider, models }) => ({ provider, ...(models === null ? {} : { allowedModels: models }) }))
    .sort((left, right) => left.provider.name.localeCompare(right.provider.name));
  return {
    label: `workspace "${workspace.slug}"`,
    workspaceId: workspace.id,
    members,
    pools: workspace.pools.map(toScopePool),
  };
}

/**
 * Tells whether a scope member exposes one of its provider's models.
 *
 * @param member - The member.
 * @param upstreamId - The model's id at the provider.
 * @returns True when the member has no allowlist or the id is on it.
 */
export function exposesModel(member: ScopeMember, upstreamId: string): boolean {
  return member.allowedModels === undefined || member.allowedModels.includes(upstreamId);
}
