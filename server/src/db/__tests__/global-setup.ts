import { PGlite } from '@electric-sql/pglite';
import { pushSchema } from 'drizzle-kit/api-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import type { TestProject } from 'vitest/node';
import * as schema from '../schema.ts';

/**
 * Works out the DDL for the tables once per run, and hands it to the test files as `schemaSql`.
 *
 * @param project - The Vitest project whose workers read the statements.
 *
 * @remarks
 * drizzle-kit takes seconds to import, so no test file loads it.
 */
export default async function setup(project: TestProject): Promise<void> {
  const client = new PGlite('memory://');
  const { sqlStatements } = await pushSchema(schema, drizzle({ client }));
  await client.close();
  project.provide('schemaSql', sqlStatements);
}
