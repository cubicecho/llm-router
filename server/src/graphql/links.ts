// The lists a workspace or a pool replaces whole: a workspace's members and pools, a pool's targets. Each is written
// inside the caller's transaction, by the `set…` mutations and by the `save…` ones alike.

import { badInput } from '@cubicecho/server-kit/graphql';
import { eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../db/client.ts';
import { pools, poolTargets, providers, workspaceMembers, workspacePools } from '../db/schema.ts';

/** One provider's place in a workspace, by the provider's id. */
export interface MemberLink {
  providerId: string;
  /** Left out, the member is enabled. */
  enabled?: boolean;
  /** The provider's model ids the workspace exposes. Null or left out, all of them. */
  models?: string[] | null;
}

/** One place a pool can send a request, by the provider's id. */
export interface TargetLink {
  providerId: string;
  /** The model's id at the provider. */
  model: string;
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
 * Looks up rows' ids by their names.
 *
 * @param rows - The rows that have one of the names, with their ids.
 * @param names - The names asked for.
 * @param what - What a row is, for the message.
 * @returns The ids, in the order of the names.
 * @throws BAD_USER_INPUT naming the first name no row has.
 */
function idsByName(rows: { id: string; name: string }[], names: readonly string[], what: string): string[] {
  const byName = new Map(rows.map((row) => [row.name, row.id]));
  return names.map((name) => {
    const id = byName.get(name);
    if (id === undefined) {
      throw badInput(`No ${what} is named "${name}"`);
    }
    return id;
  });
}

/**
 * Looks up providers' ids by their names.
 *
 * @param tx - The transaction.
 * @param names - Provider names.
 * @returns Their ids, in the same order.
 * @throws BAD_USER_INPUT naming the first that no provider has.
 */
export async function providerIdsByName(tx: Transaction, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) {
    return [];
  }
  const rows = await tx
    .select({ id: providers.id, name: providers.name })
    .from(providers)
    .where(inArray(providers.name, [...names]));
  return idsByName(rows, names, 'provider');
}

/**
 * Looks up pools' ids by their names.
 *
 * @param tx - The transaction.
 * @param names - Pool names.
 * @returns Their ids, in the same order.
 * @throws BAD_USER_INPUT naming the first that no pool has.
 */
export async function poolIdsByName(tx: Transaction, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) {
    return [];
  }
  const rows = await tx
    .select({ id: pools.id, name: pools.name })
    .from(pools)
    .where(inArray(pools.name, [...names]));
  return idsByName(rows, names, 'pool');
}

/**
 * Replaces a workspace's members with exactly these.
 *
 * @param tx - The transaction.
 * @param workspaceId - The workspace.
 * @param members - Its members.
 * @throws BAD_USER_INPUT when a member names no provider.
 */
export async function replaceWorkspaceMembers(
  tx: Transaction,
  workspaceId: string,
  members: readonly MemberLink[],
): Promise<void> {
  await assertProvidersExist(
    tx,
    members.map((member) => member.providerId),
  );
  await tx.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, workspaceId));
  if (members.length > 0) {
    const rows = members.map(({ providerId, enabled, models }) => ({
      workspaceId,
      providerId,
      enabled: enabled ?? true,
      models: models ?? null,
    }));
    await tx.insert(workspaceMembers).values(rows);
  }
}

/**
 * Replaces the pools a workspace serves with exactly these.
 *
 * @param tx - The transaction.
 * @param workspaceId - The workspace.
 * @param poolIds - The pools; one named twice is served once.
 * @throws BAD_USER_INPUT when an id names no pool.
 */
export async function replaceWorkspacePools(
  tx: Transaction,
  workspaceId: string,
  poolIds: readonly string[],
): Promise<void> {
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
}

/**
 * Replaces a pool's targets with exactly these, in this order.
 *
 * @param tx - The transaction.
 * @param poolId - The pool.
 * @param targets - Its targets.
 * @throws BAD_USER_INPUT when a target names no provider or no model.
 */
export async function replacePoolTargets(
  tx: Transaction,
  poolId: string,
  targets: readonly TargetLink[],
): Promise<void> {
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
}
