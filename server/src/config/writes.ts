// The config shapes written as rows. A name finds its row, so saving one that exists replaces it.
import type { PoolConfig, ProviderConfig, WorkspaceConfig } from '@llm-router/shared';
import { eq, inArray } from 'drizzle-orm';
import type { DB, Transaction } from '../db/client.ts';
import { pools, poolTargets, providers, workspaceMembers, workspacePools, workspaces } from '../db/schema.ts';

/** A connection, or the transaction a larger write runs in. */
type Writer = DB | Transaction;

/**
 * Finds the ids behind provider names.
 *
 * @param db - Read for the providers.
 * @param names - The names.
 * @returns The id of each name that exists.
 */
async function providerIds(db: Writer, names: readonly string[]): Promise<Map<string, string>> {
  const rows = await db
    .select()
    .from(providers)
    .where(inArray(providers.name, [...names]));
  return new Map(rows.map((row) => [row.name, row.id]));
}

/**
 * Creates or replaces a provider.
 *
 * @param db - Where it is written.
 * @param config - The provider; its `name` is the key.
 */
export async function saveProvider(db: Writer, config: ProviderConfig): Promise<void> {
  const values = {
    displayName: config.displayName ?? null,
    description: config.description ?? null,
    enabled: config.enabled,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey ?? null,
    headers: config.headers,
  };
  await db
    .insert(providers)
    .values({ name: config.name, ...values })
    .onConflictDoUpdate({ target: providers.name, set: { ...values, updatedAt: new Date() } });
}

/**
 * Creates or replaces a pool, with exactly the targets it names.
 *
 * @param db - Where it is written.
 * @param config - The pool; its `name` is the key. A target whose provider does not exist is left out.
 */
export async function savePool(db: Writer, config: PoolConfig): Promise<void> {
  const values = {
    displayName: config.displayName ?? null,
    description: config.description ?? null,
    enabled: config.enabled,
    strategy: config.strategy,
    affinity: config.affinity,
    maxLoadFactor: config.maxLoadFactor ?? null,
  };
  await db.transaction(async (tx) => {
    const [pool] = await tx
      .insert(pools)
      .values({ name: config.name, ...values })
      .onConflictDoUpdate({ target: pools.name, set: { ...values, updatedAt: new Date() } })
      .returning();
    if (pool === undefined) {
      throw new Error(`Pool "${config.name}" was not written`);
    }
    const idByName = await providerIds(
      tx,
      config.targets.map((target) => target.provider),
    );
    const targets = config.targets.flatMap(({ provider, model }, position) => {
      const providerId = idByName.get(provider);
      return providerId === undefined ? [] : [{ poolId: pool.id, providerId, model, position }];
    });
    await tx.delete(poolTargets).where(eq(poolTargets.poolId, pool.id));
    if (targets.length > 0) {
      await tx.insert(poolTargets).values(targets);
    }
  });
}

/**
 * Creates or replaces a workspace, with exactly the members and pools it names.
 *
 * @param db - Where it is written.
 * @param config - The workspace; its `slug` is the key. A member or pool that does not exist is left out.
 */
export async function saveWorkspace(db: Writer, config: WorkspaceConfig): Promise<void> {
  const values = { name: config.name, description: config.description ?? null, enabled: config.enabled };
  await db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({ slug: config.slug, ...values })
      .onConflictDoUpdate({ target: workspaces.slug, set: { ...values, updatedAt: new Date() } })
      .returning();
    if (workspace === undefined) {
      throw new Error(`Workspace "${config.slug}" was not written`);
    }
    const workspaceId = workspace.id;
    const idByName = await providerIds(tx, Object.keys(config.members));
    const members = Object.entries(config.members).flatMap(([name, { enabled, models }]) => {
      const providerId = idByName.get(name);
      return providerId === undefined ? [] : [{ workspaceId, providerId, enabled, models: models ?? null }];
    });
    await tx.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, workspaceId));
    if (members.length > 0) {
      await tx.insert(workspaceMembers).values(members);
    }
    const poolRows = await tx.select().from(pools).where(inArray(pools.name, config.pools));
    await tx.delete(workspacePools).where(eq(workspacePools.workspaceId, workspaceId));
    if (poolRows.length > 0) {
      await tx.insert(workspacePools).values(poolRows.map((pool) => ({ workspaceId, poolId: pool.id })));
    }
  });
}
