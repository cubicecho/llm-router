// The rows read back as the config shapes, so a test can compare what was written with what a 1.x file held.
import {
  type PoolConfig,
  type ProviderConfig,
  poolConfigSchema,
  providerConfigSchema,
  type WorkspaceConfig,
  workspaceConfigSchema,
} from '@llm-router/shared';
import type { DB } from '../../db/client.ts';
import type { ProviderRow } from '../../db/schema.ts';

/**
 * Drops the null columns, which the config shapes spell as an absent key, and the ids and dates they do not have.
 *
 * @param row - The columns.
 * @returns The rest.
 */
function configColumns({
  id: _id,
  createdAt: _c,
  updatedAt: _u,
  ...row
}: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
}

/**
 * Reads a provider row as its config.
 *
 * @param row - The row.
 * @returns The config, key included.
 */
export function providerFromRow(row: ProviderRow): ProviderConfig {
  return providerConfigSchema.parse(configColumns(row));
}

/**
 * Lists the providers.
 *
 * @param db - Read for them.
 * @returns Every provider, in name order.
 */
export async function readProviders(db: DB): Promise<ProviderConfig[]> {
  const rows = await db.query.providers.findMany({ orderBy: { name: 'asc' } });
  return rows.map(providerFromRow);
}

/**
 * Lists the pools.
 *
 * @param db - Read for them.
 * @returns Every pool with its targets, in name order.
 */
export async function readPools(db: DB): Promise<PoolConfig[]> {
  const rows = await db.query.pools.findMany({
    orderBy: { name: 'asc' },
    with: { targets: { orderBy: { position: 'asc', id: 'asc' }, with: { provider: true } } },
  });
  return rows.map(({ targets, ...pool }) =>
    poolConfigSchema.parse({
      ...configColumns(pool),
      targets: targets.map(({ provider, model }) => ({ provider: provider.name, model })),
    }),
  );
}

/**
 * Lists the workspaces.
 *
 * @param db - Read for them.
 * @returns Every workspace with its members and pools, in name order.
 */
export async function readWorkspaces(db: DB): Promise<WorkspaceConfig[]> {
  const rows = await db.query.workspaces.findMany({
    orderBy: { name: 'asc' },
    with: { members: { with: { provider: true } }, pools: { orderBy: { name: 'asc' } } },
  });
  return rows.map(({ members, pools, ...workspace }) => {
    const entries = members.map(
      ({ provider, enabled, models }) => [provider.name, configColumns({ enabled, models })] as const,
    );
    return workspaceConfigSchema.parse({
      ...configColumns(workspace),
      members: Object.fromEntries(entries.sort(([left], [right]) => left.localeCompare(right))),
      pools: pools.map((pool) => pool.name),
    });
  });
}
