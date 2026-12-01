// Moves a router's old JSON files into an empty database, once. Safe to delete when no 1.x router is left.
import { existsSync } from 'node:fs';
import { readdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import {
  type PoolConfig,
  type ProviderConfig,
  poolConfigSchema,
  providerConfigSchema,
  tokenUsageSchema,
  type WorkspaceConfig,
  workspaceConfigSchema,
} from '@llm-router/shared';
import { z } from 'zod';
import { errorMessage } from '../core/errors.ts';
import type { DB } from '../db/client.ts';
import { pools, providers, usage, workspaces } from '../db/schema.ts';
import { savePool, saveProvider, saveWorkspace } from './writes.ts';

/** Put after the name of what has been imported. */
const IMPORTED_SUFFIX = '.imported';
/** Where each kind's files are, under `config/`. */
const FILE_DIRS = { providers: 'providers', pools: 'pools', workspaces: 'workspaces' } as const;
/** How many usage rows one statement inserts. Postgres takes 65,535 parameters, and a row has 7. */
const USAGE_BATCH_ROWS = 1000;

/** The settings that are environment variables now, and what `settings.json` held when nobody had changed them. */
const MOVED_SETTINGS = [
  { key: 'port', variable: 'PORT', unchanged: '3000' },
  { key: 'host', variable: 'HOST', unchanged: '' },
  { key: 'responseTimeoutMs', variable: 'RESPONSE_TIMEOUT_MS', unchanged: '600000' },
  { key: 'allowedOrigins', variable: 'ALLOWED_ORIGINS', unchanged: '' },
] as const;

/** One line of an old `usage.json`. */
const usageEntrySchema = tokenUsageSchema.extend({
  day: z.iso.date().optional(),
  workspace: z.string().optional(),
  provider: z.string(),
  upstreamId: z.string(),
});
type UsageEntry = z.infer<typeof usageEntrySchema>;

const usageFileSchema = z.object({ entries: z.array(usageEntrySchema) });
/** What `usage.json` held before counts had a day and a workspace. */
const legacyUsageFileSchema = z.object({
  providers: z.record(z.string(), z.record(z.string(), tokenUsageSchema)),
});

/** Everything the old files hold. */
interface OldFiles {
  providers: ProviderConfig[];
  pools: PoolConfig[];
  workspaces: WorkspaceConfig[];
  usage: UsageEntry[];
}

/**
 * Reads every JSON file of a directory. One that does not parse is logged and skipped, and stays on disk.
 *
 * @typeParam T - What each file holds.
 * @param dir - The directory; a missing one holds nothing.
 * @param parse - Reads a file's value. Throws when it is not valid.
 * @returns What the valid files hold.
 */
async function readDirectory<T>(dir: string, parse: (value: unknown) => T): Promise<T[]> {
  const names = existsSync(dir) ? await readdir(dir) : [];
  const found: T[] = [];
  for (const name of names.filter((candidate) => candidate.endsWith('.json'))) {
    const file = path.join(dir, name);
    try {
      found.push(parse(JSON.parse(await readFile(file, 'utf8'))));
    } catch (error) {
      console.warn(`[db] not imported, ${file} is not valid: ${errorMessage(error)}`);
    }
  }
  return found;
}

/**
 * Reads an old usage file, in either shape it has had.
 *
 * @param file - The file; a missing or invalid one holds nothing.
 * @returns Its lines.
 */
async function readUsageFile(file: string): Promise<UsageEntry[]> {
  if (existsSync(file) === false) {
    return [];
  }
  try {
    const stored: unknown = JSON.parse(await readFile(file, 'utf8'));
    const legacy = legacyUsageFileSchema.safeParse(stored);
    if (legacy.success) {
      return Object.entries(legacy.data.providers).flatMap(([provider, models]) =>
        Object.entries(models).map(([upstreamId, counts]) => ({ provider, upstreamId, ...counts })),
      );
    }
    return usageFileSchema.parse(stored).entries;
  } catch (error) {
    console.warn(`[db] not imported, ${file} is not valid: ${errorMessage(error)}`);
    return [];
  }
}

/**
 * Says which environment variables to set for the settings an operator had changed.
 *
 * @param file - The old `settings.json`.
 */
async function reportSettings(file: string): Promise<void> {
  if (existsSync(file) === false) {
    return;
  }
  try {
    const stored = z.record(z.string(), z.unknown()).parse(JSON.parse(await readFile(file, 'utf8')));
    for (const { key, variable, unchanged } of MOVED_SETTINGS) {
      const value = String(stored[key] ?? unchanged);
      if (value !== unchanged) {
        console.warn(`[config] settings.json is no longer read. Set ${variable}=${value} to keep its ${key}.`);
      }
    }
  } catch (error) {
    console.warn(`[config] settings.json is no longer read, and could not be: ${errorMessage(error)}`);
  }
}

/**
 * Writes what the old files hold, all of it or nothing.
 *
 * @param db - The empty database.
 * @param old - What the files hold.
 */
async function writeAll(db: DB, old: OldFiles): Promise<void> {
  await db.transaction(async (tx) => {
    for (const provider of old.providers) {
      await saveProvider(tx, provider);
    }
    for (const pool of old.pools) {
      await savePool(tx, pool);
    }
    for (const workspace of old.workspaces) {
      await saveWorkspace(tx, workspace);
    }
    const providerRows = await tx.select().from(providers);
    const workspaceRows = await tx.select().from(workspaces);
    const providerIdByName = new Map(providerRows.map((row) => [row.name, row.id]));
    const workspaceIdBySlug = new Map(workspaceRows.map((row) => [row.slug, row.id]));
    const rows = old.usage.flatMap((entry) => {
      const providerId = providerIdByName.get(entry.provider);
      const counts = { requests: entry.requests, inputTokens: entry.inputTokens, outputTokens: entry.outputTokens };
      const workspaceId = workspaceIdBySlug.get(entry.workspace ?? '') ?? null;
      return providerId === undefined
        ? []
        : [{ providerId, workspaceId, model: entry.upstreamId, day: entry.day ?? null, ...counts }];
    });
    for (let start = 0; start < rows.length; start += USAGE_BATCH_ROWS) {
      await tx.insert(usage).values(rows.slice(start, start + USAGE_BATCH_ROWS));
    }
  });
}

/**
 * Imports the old files into an empty database, then renames them. Does nothing when the database holds anything, or
 * there are no files.
 *
 * @param db - The database, migrated.
 * @param dataDir - The directory that held `config/` and `usage.json`.
 */
export async function importFiles(db: DB, dataDir: string): Promise<void> {
  const configDir = path.join(dataDir, 'config');
  const usageFile = path.join(dataDir, 'usage.json');
  const found = [configDir, usageFile].filter((file) => existsSync(file));
  const counts = await Promise.all([providers, pools, workspaces].map((table) => db.$count(table)));
  const isEmpty = counts.every((count) => count === 0);
  if (found.length === 0 || isEmpty === false) {
    return;
  }
  const inConfig = (dir: string) => path.join(configDir, dir);
  const old: OldFiles = {
    providers: await readDirectory(inConfig(FILE_DIRS.providers), (value) => providerConfigSchema.parse(value)),
    pools: await readDirectory(inConfig(FILE_DIRS.pools), (value) => poolConfigSchema.parse(value)),
    workspaces: await readDirectory(inConfig(FILE_DIRS.workspaces), (value) => workspaceConfigSchema.parse(value)),
    usage: await readUsageFile(usageFile),
  };
  await writeAll(db, old);
  await reportSettings(path.join(configDir, 'settings.json'));
  for (const file of found) {
    await rename(file, `${file}${IMPORTED_SUFFIX}`);
  }
  console.log(
    `[db] imported ${old.providers.length} provider(s), ${old.pools.length} pool(s), ` +
      `${old.workspaces.length} workspace(s) and ${old.usage.length} usage line(s) from ${dataDir}`,
  );
}
