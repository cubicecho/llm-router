import { id, timestamps } from '@cubicecho/server-kit/columns';
import { boolean, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** A chosen set of providers and pools, served as its own endpoint. */
export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    name: text('name').notNull(),
    /** The route segment at /w/<slug>/v1. `workspaceSlugSchema` rules. */
    slug: text('slug').notNull(),
    description: text('description'),
    /** False answers its endpoint with a 404 without deleting it. */
    enabled: boolean('enabled').notNull().default(true),
    ...timestamps(),
  },
  (table) => [uniqueIndex('uq_workspaces_slug').on(table.slug)],
);

/** A workspace row as read. */
export type WorkspaceRow = typeof workspaces.$inferSelect;
