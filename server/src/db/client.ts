import { fileURLToPath } from 'node:url';
import { connectionOptions } from '@cubicecho/server-kit/db';
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { POOL_DEFAULTS } from '../core/defaults.ts';
import { relations } from './relations.ts';

/** The committed migrations. */
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** The Drizzle client. postgres-js in the router; tests pass PGlite, which runs the same SQL. */
export type DB = PgAsyncDatabase<PgQueryResultHKT, typeof relations>;
/** The transaction a multi-row write runs in. */
export type Transaction = Parameters<Parameters<DB['transaction']>[0]>[0];

/** The router's database, and what boot and shutdown do with it. */
export interface Database {
  db: DB;
  /** Applies the committed migrations. */
  ensureSchema: () => Promise<void>;
  /** Closes it after the server has drained. */
  close: () => Promise<void>;
}

/**
 * Opens the router's Postgres. Nothing connects until the first query.
 *
 * @param url - Where it is.
 * @param isProduction - Whether TLS is insisted on for a remote host.
 * @returns The database.
 */
export function openDatabase(url: string, isProduction: boolean): Database {
  const db = drizzle({ connection: { url, ...connectionOptions(url, isProduction) }, relations });
  return {
    db,
    ensureSchema: async () => {
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    },
    close: () => db.$client.end({ timeout: POOL_DEFAULTS.closeTimeoutSeconds }),
  };
}
