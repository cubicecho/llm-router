import { PGlite } from '@electric-sql/pglite';
import { getTableName, is, sql, Table } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { inject } from 'vitest';
import { relations } from '../relations.ts';
import * as schema from '../schema.ts';

declare module 'vitest' {
  interface ProvidedContext {
    /** The DDL for the tables, worked out once per run by `global-setup.ts`. */
    schemaSql: string[];
  }
}

/** Every table, quoted for a statement that names them all. */
const TABLE_LIST = Object.values(schema)
  .flatMap((value) => (is(value, Table) ? [`"${getTableName(value)}"`] : []))
  .join(', ');

/**
 * Boots an in-memory Postgres holding the tables. Slow, so a file makes one in `beforeAll`.
 *
 * @returns The db.
 */
export async function createTestDb() {
  const client = new PGlite('memory://');
  for (const statement of inject('schemaSql')) {
    await client.exec(statement);
  }
  return drizzle({ client, relations });
}

/** A drizzle db over PGlite. */
export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/**
 * Empties every table.
 *
 * @param db - The test db.
 */
export async function resetTestDb(db: TestDb): Promise<void> {
  await db.execute(sql.raw(`TRUNCATE TABLE ${TABLE_LIST} CASCADE`));
}

/**
 * Shuts a test db down. One left open holds its whole Postgres in memory.
 *
 * @param db - The test db.
 */
export async function closeTestDb(db: TestDb): Promise<void> {
  await db.$client.close();
}
