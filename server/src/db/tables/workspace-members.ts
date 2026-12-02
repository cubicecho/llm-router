import { id, timestamps } from '@cubicecho/server-kit/columns';
import { boolean, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { providers } from './providers.ts';
import { workspaces } from './workspaces.ts';

/** A provider's place in a workspace. */
export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** False leaves the provider out, and keeps its allowlist. */
    enabled: boolean('enabled').notNull().default(true),
    /** The provider's model ids the workspace exposes. Null exposes all of them. */
    models: text('models').array(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('uq_workspace_members_workspace_id_provider_id').on(table.workspaceId, table.providerId),
    index('idx_workspace_members_provider_id').on(table.providerId),
  ],
);

/** A membership row as read. */
export type WorkspaceMemberRow = typeof workspaceMembers.$inferSelect;
