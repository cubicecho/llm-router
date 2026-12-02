import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { pools } from './pools.ts';
import { workspaces } from './workspaces.ts';

/** The pools a workspace serves, whatever its members. */
export const workspacePools = pgTable(
  'workspace_pools',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => pools.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.poolId] }),
    index('idx_workspace_pools_pool_id').on(table.poolId),
  ],
);
