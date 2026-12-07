import { OPERATION_LIMIT_DEFAULTS } from '@cubicecho/server-kit/graphql';
import { buildSchema } from '@vantreeseba/drizzle-graphql';
import type { GraphQLSchema } from 'graphql';
import type { DB } from '../db/client.ts';
import { mapDatabaseError } from './database-errors.ts';
import { applyRouterFields } from './router-fields.ts';
import { applySaveFields } from './saves.ts';
import { writeHooks } from './write-hooks.ts';

/**
 * Builds the schema /graphql serves: generated CRUD over the tables, and the router's own fields.
 *
 * @param db - The database the resolvers query. Tests pass PGlite.
 * @returns The schema.
 *
 * @remarks
 * A provider's API key is never served, filtered on or written through CRUD: `setProviderApiKey` writes it, and
 * `apiKeySet` says whether there is one. Usage rows are written by the proxy alone, so they are read-only here. The
 * lists a workspace or pool replaces whole have their own `set…` mutations, so their generated writes are off. A save
 * that writes a row and its key, members, pools or targets at once is one `save…` mutation, in one transaction.
 */
export function createSchema(db: DB): GraphQLSchema {
  const readOnly = new Set(['usage', 'workspaceMembers', 'workspacePools', 'poolTargets']);
  const writable = (table: string): boolean => readOnly.has(table) === false;
  const { schema } = buildSchema(db, {
    prefixes: { insert: 'create', update: 'update', delete: 'delete' },
    typeNameMapper: 'singularize',
    // `least-busy` is no GraphQL name: its value would be `Option1`. Named in constant case, it reads `LEAST_BUSY`.
    enumValueNameMapper: 'constant',
    exclude: { columns: { providers: ['apiKey'] } },
    fieldColumns: { providers: { apiKeySet: ['apiKey'] }, workspaces: { path: ['slug'] } },
    features: {
      insert: writable,
      update: writable,
      updateMany: writable,
      delete: writable,
      upsert: false,
      // The hooks read the root field's arguments, not a nested child's.
      nestedWrites: false,
    },
    limits: { defaultLimit: OPERATION_LIMIT_DEFAULTS.defaultPageSize, maxLimit: OPERATION_LIMIT_DEFAULTS.maxPageSize },
    complexity: true,
    onWrite: writeHooks,
    onError: mapDatabaseError,
  });
  return applySaveFields(applyRouterFields(schema));
}
