import { id, moment } from '@cubicecho/server-kit/columns';
import { bigint, date, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pools } from './pools.ts';
import { providers } from './providers.ts';
import { workspaces } from './workspaces.ts';

/** What answered requests cost, as the providers reported it: a row per request. Every total is a sum over it. */
export const usage = pgTable(
  'usage',
  {
    id: id(),
    /** The router's local day. Null for imported counts too old to have kept theirs. */
    day: date('day', { mode: 'string' }),
    /** The workspace it came through. Null for the global endpoint and for a deleted workspace. */
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
    /** The pool the request named, when it named one. Null for a model asked for directly and for a deleted pool. */
    poolId: uuid('pool_id').references(() => pools.id, { onDelete: 'set null' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** The model's id at the provider. */
    model: text('model').notNull(),
    /** More than one only for imported counts. */
    requests: integer('requests').notNull().default(1),
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
    createdAt: moment('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('idx_usage_provider_id_day').on(table.providerId, table.day),
    index('idx_usage_workspace_id_day').on(table.workspaceId, table.day),
    index('idx_usage_pool_id_day').on(table.poolId, table.day),
  ],
);

/** A usage row as read. */
export type UsageRow = typeof usage.$inferSelect;
