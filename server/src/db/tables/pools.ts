import { id, timestamps } from '@cubicecho/server-kit/columns';
import { MIN_LOAD_FACTOR, PoolAffinity, PoolStrategy } from '@llm-router/shared';
import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** One model id, the pool's name, served by several targets. */
export const pools = pgTable(
  'pools',
  {
    id: id(),
    /** The model id clients ask for. `poolNameSchema` rules, so it is never a provider's model id. */
    name: text('name').notNull(),
    displayName: text('display_name'),
    description: text('description'),
    /** False drops the pool from every endpoint without deleting it. */
    enabled: boolean('enabled').notNull().default(true),
    /** How a request that no sticky key decides is placed. */
    strategy: text('strategy', { enum: [PoolStrategy.RoundRobin, PoolStrategy.LeastBusy, PoolStrategy.Random] })
      .notNull()
      .default(PoolStrategy.LeastBusy),
    /** Whether requests that share a key go to the same target. */
    affinity: text('affinity', { enum: [PoolAffinity.None, PoolAffinity.Sticky] })
      .notNull()
      .default(PoolAffinity.Sticky),
    /** Bounded load: how far over the pool's average a target may be. Null sets no bound. */
    maxLoadFactor: doublePrecision('max_load_factor'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_pools_name').on(table.name),
    check('ck_pools_strategy', sql`${table.strategy} in ('round-robin', 'least-busy', 'random')`),
    check('ck_pools_affinity', sql`${table.affinity} in ('none', 'sticky')`),
    check('ck_pools_max_load_factor', sql`${table.maxLoadFactor} >= ${sql.raw(String(MIN_LOAD_FACTOR))}`),
  ],
);

/** A pool row as read. */
export type PoolRow = typeof pools.$inferSelect;
