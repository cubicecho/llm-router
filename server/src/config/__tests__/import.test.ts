import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { providers } from '../../db/schema.ts';
import { readUsage } from '../../usage/summary.ts';
import { importFiles } from '../import.ts';
import { readPools, readProviders, readWorkspaces } from './read-config.ts';

describe('importFiles', () => {
  let db: TestDb;
  let dataDir: string;
  const warn = vi.fn();

  const write = async (file: string, value: unknown): Promise<void> => {
    const target = path.join(dataDir, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, typeof value === 'string' ? value : JSON.stringify(value));
  };

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));

  beforeEach(async () => {
    await resetTestDb(db);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(warn);
    warn.mockReset();
    dataDir = await mkdtemp(path.join(tmpdir(), 'llm-router-import-'));
    const alpha = { name: 'alpha', baseUrl: 'http://alpha.test/v1', apiKey: 'sk', headers: { 'X-A': 'b' } };
    await write('config/providers/alpha.json', { ...alpha, handAdded: true });
    await write('config/pools/shared.json', {
      name: 'shared',
      maxLoadFactor: 1.5,
      targets: [
        { provider: 'alpha', model: 'a' },
        { provider: 'gone', model: 'a' },
        { provider: 'alpha', model: 'a' },
      ],
    });
    await write('config/workspaces/team.json', {
      name: 'Team',
      slug: 'team',
      members: { alpha: { enabled: false, models: ['a'] }, gone: {} },
      pools: ['shared', 'gone'],
    });
    await write('config/settings.json', {
      port: 3000,
      authToken: 'secret',
      allowedOrigins: ['https://a', 'https://b'],
    });
    await write('usage.json', {
      entries: [
        {
          day: '2026-11-30',
          workspace: 'team',
          provider: 'alpha',
          upstreamId: 'a',
          requests: 2,
          inputTokens: 9,
          outputTokens: 1,
        },
        { provider: 'alpha', upstreamId: 'a', requests: 5, inputTokens: 1, outputTokens: 1 },
        { provider: 'gone', upstreamId: 'a', requests: 1, inputTokens: 1, outputTokens: 1 },
      ],
    });
  });
  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('moves every provider, pool and workspace over, without links to what does not exist', async () => {
    await importFiles(db, dataDir);
    expect(await readProviders(db)).toMatchObject([{ name: 'alpha', apiKey: 'sk', headers: { 'X-A': 'b' } }]);
    expect(await readPools(db)).toMatchObject([
      {
        name: 'shared',
        maxLoadFactor: 1.5,
        targets: [
          { provider: 'alpha', model: 'a' },
          { provider: 'alpha', model: 'a' },
        ],
      },
    ]);
    const members = { alpha: { enabled: false, models: ['a'] } };
    expect(await readWorkspaces(db)).toMatchObject([{ slug: 'team', members, pools: ['shared'] }]);
  });

  it('moves the usage over, under the workspace it came through', async () => {
    await importFiles(db, dataDir);
    const summary = await readUsage(db, new Date('2026-12-01T12:00:00'));
    expect(summary.providers).toMatchObject([{ provider: 'alpha', requests: 7, inputTokens: 10 }]);
    expect(summary.workspaces).toMatchObject([{ workspace: 'team', requests: 2 }]);
  });

  it('reads the usage shape from before counts had a day', async () => {
    const counts = { requests: 3, inputTokens: 1, outputTokens: 1 };
    await write('usage.json', { providers: { alpha: { a: counts } } });
    await importFiles(db, dataDir);
    expect((await readUsage(db)).providers).toMatchObject([{ provider: 'alpha', requests: 3, days: [] }]);
  });

  it('keeps the files under another name, and does not import twice', async () => {
    await importFiles(db, dataDir);
    expect(existsSync(path.join(dataDir, 'config.imported/providers/alpha.json'))).toBe(true);
    expect(existsSync(path.join(dataDir, 'usage.json.imported'))).toBe(true);
    await write('config/providers/beta.json', { name: 'beta', baseUrl: 'http://beta.test/v1' });
    await importFiles(db, dataDir);
    expect(await db.$count(providers)).toBe(1);
    expect(existsSync(path.join(dataDir, 'config'))).toBe(true);
  });

  it('names the variables to set for changed settings, and never the token', async () => {
    await importFiles(db, dataDir);
    const said = warn.mock.calls.flat().join('\n');
    expect(said).toContain('ALLOWED_ORIGINS=https://a,https://b');
    expect(said).not.toContain('PORT');
    expect(said).not.toContain('secret');
  });

  it('skips a file that is not valid and imports the rest', async () => {
    await write('config/providers/broken.json', '{nope');
    await write('usage.json', '{nope');
    await importFiles(db, dataDir);
    expect(await db.$count(providers)).toBe(1);
    expect(warn.mock.calls.flat().join('\n')).toContain('broken.json');
  });
});
