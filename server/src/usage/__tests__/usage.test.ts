import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { providers, usage, workspaces } from '../../db/schema.ts';
import { UsageLog } from '../log.ts';
import { readUsage } from '../summary.ts';

const NOW = new Date('2026-12-01T12:00:00');

describe('usage', () => {
  let db: TestDb;
  let providerId: string;
  let workspaceId: string;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));

  beforeEach(async () => {
    await resetTestDb(db);
    const [provider] = await db
      .insert(providers)
      .values({ name: 'alpha', baseUrl: 'http://alpha.test/v1' })
      .returning();
    const [workspace] = await db.insert(workspaces).values({ name: 'Team', slug: 'team' }).returning();
    providerId = provider?.id ?? '';
    workspaceId = workspace?.id ?? '';
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds up a row per request, under the provider and the workspace it came through', async () => {
    const log = new UsageLog(db, () => NOW);
    log.record({ providerId, upstreamId: 'small' }, { inputTokens: 5, outputTokens: 2 });
    log.record({ providerId, workspaceId, upstreamId: 'small' }, { inputTokens: 1, outputTokens: 1 });
    log.record({ providerId, workspaceId, upstreamId: 'large' });
    await log.settle();

    const summary = await readUsage(db, NOW);
    expect(summary.providers).toEqual([
      {
        provider: 'alpha',
        requests: 3,
        inputTokens: 6,
        outputTokens: 3,
        models: [
          { upstreamId: 'large', requests: 1, inputTokens: 0, outputTokens: 0 },
          { upstreamId: 'small', requests: 2, inputTokens: 6, outputTokens: 3 },
        ],
        days: [{ day: '2026-12-01', requests: 3, inputTokens: 6, outputTokens: 3 }],
      },
    ]);
    expect(summary.workspaces).toMatchObject([{ workspace: 'team', requests: 2 }]);
  });

  it('keeps old and undated counts in the totals, and lists only recent days', async () => {
    await db.insert(usage).values([
      { providerId, model: 'small', day: '2026-11-30' },
      { providerId, model: 'small', day: '2025-01-01' },
      { providerId, model: 'small', day: null, requests: 40, inputTokens: 3_000_000_000 },
    ]);
    const { providers: summaries } = await readUsage(db, NOW);
    expect(summaries).toMatchObject([{ requests: 42, inputTokens: 3_000_000_000 }]);
    expect(summaries[0]?.days.map(({ day }) => day)).toEqual(['2026-11-30']);
  });

  it('logs a request it cannot count, and carries on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = new UsageLog(db, () => NOW);
    log.record({ providerId: '01900000-0000-7000-8000-000000000000', upstreamId: 'small' });
    await log.settle();
    expect(warn).toHaveBeenCalledOnce();
    expect(await db.$count(usage)).toBe(0);
  });
});
