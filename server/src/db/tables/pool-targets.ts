import { id, timestamps } from '@cubicecho/server-kit/columns';
import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pools } from './pools.ts';
import { providers } from './providers.ts';

/** One place a pool can send a request: a provider and the model's id there. */
export const poolTargets = pgTable(
  'pool_targets',
  {
    id: id(),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => pools.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** The model's id at the provider. */
    model: text('model').notNull(),
    /** Its place in the pool's order, which breaks ties. Gaps are fine. */
    position: integer('position').notNull(),
    ...timestamps(),
  },
  (table) => [
    index('idx_pool_targets_pool_id_position').on(table.poolId, table.position),
    index('idx_pool_targets_provider_id').on(table.providerId),
  ],
);

/** A target row as read. */
export type PoolTargetRow = typeof poolTargets.$inferSelect;
