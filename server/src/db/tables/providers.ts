import { id, timestamps } from '@cubicecho/server-kit/columns';
import { boolean, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** An OpenAI-compatible model server the router forwards to. */
export const providers = pgTable(
  'providers',
  {
    id: id(),
    /** The prefix of its model ids. `providerNameSchema` rules, so it never holds a slash. */
    name: text('name').notNull(),
    displayName: text('display_name'),
    description: text('description'),
    /** False drops its models from every endpoint without deleting it. */
    enabled: boolean('enabled').notNull().default(true),
    /** The OpenAI base URL, version path included. */
    baseUrl: text('base_url').notNull(),
    /** Sent upstream as a bearer token. Plaintext, and never served. */
    apiKey: text('api_key'),
    /** Extra headers sent upstream; one named like a default header replaces it. */
    headers: jsonb('headers').$type<Record<string, string>>().notNull().default({}),
    ...timestamps(),
  },
  (table) => [uniqueIndex('uq_providers_name').on(table.name)],
);

/** A provider row as read. */
export type ProviderRow = typeof providers.$inferSelect;
