// Prints the schema /graphql serves, for the app's codegen. Nothing connects: postgres-js waits for a query.
import { mkdir, writeFile } from 'node:fs/promises';
import { printSchema } from 'graphql';
import { openDatabase } from '../db/client.ts';
import { createSchema } from './build-schema.ts';

const OUTPUT_DIR = new URL('../../__generated__/', import.meta.url);
const { db, close } = openDatabase('postgres://codegen@127.0.0.1/codegen', false);
await mkdir(OUTPUT_DIR, { recursive: true });
await writeFile(new URL('schema.graphql', OUTPUT_DIR), printSchema(createSchema(db)), 'utf8');
await close();
