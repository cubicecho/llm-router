import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pools, poolTargets, providers, usage, workspaceMembers, workspacePools, workspaces } from '../schema.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from './test-db.ts';

describe('links between tables', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));

  beforeEach(async () => {
    await resetTestDb(db);
    const [provider] = await db
      .insert(providers)
      .values({ name: 'openai', baseUrl: 'https://api.test/v1' })
      .returning();
    const [workspace] = await db.insert(workspaces).values({ name: 'Team', slug: 'team' }).returning();
    const [pool] = await db.insert(pools).values({ name: 'fast' }).returning();
    const providerId = provider?.id ?? '';
    const workspaceId = workspace?.id ?? '';
    const poolId = pool?.id ?? '';
    await db.insert(workspaceMembers).values({ workspaceId, providerId, models: ['gpt'] });
    await db.insert(poolTargets).values({ poolId, providerId, model: 'gpt', position: 0 });
    await db.insert(workspacePools).values({ workspaceId, poolId });
    await db.insert(usage).values({ day: '2026-12-01', workspaceId, poolId, providerId, model: 'gpt' });
  });

  it('takes a deleted provider out of workspaces and pools, and its usage with it', async () => {
    await db.delete(providers);
    expect(await db.$count(workspaceMembers)).toBe(0);
    expect(await db.$count(poolTargets)).toBe(0);
    expect(await db.$count(usage)).toBe(0);
    expect(await db.$count(pools)).toBe(1);
  });

  it('keeps a deleted workspace’s usage under its provider', async () => {
    await db.delete(workspaces);
    const [row] = await db.select().from(usage);
    expect(row).toMatchObject({ workspaceId: null, requests: 1 });
  });

  it('takes a deleted pool off every workspace, and keeps its usage under its provider', async () => {
    await db.delete(pools);
    expect(await db.$count(workspacePools)).toBe(0);
    expect(await db.$count(workspaces)).toBe(1);
    const [row] = await db.select().from(usage);
    expect(row).toMatchObject({ poolId: null, requests: 1 });
  });

  it('refuses a second provider with the same name', async () => {
    const second = db.insert(providers).values({ name: 'openai', baseUrl: 'https://other.test/v1' });
    await expect(second).rejects.toThrow();
  });

  it('refuses a load factor no target could stay under', async () => {
    await expect(db.insert(pools).values({ name: 'tight', maxLoadFactor: 0.5 })).rejects.toThrow();
  });

  it('reads a workspace with its members, pools and targets in one query', async () => {
    const found = await db.query.workspaces.findFirst({
      where: { slug: 'team' },
      with: { members: { with: { provider: true } }, pools: { with: { targets: { with: { provider: true } } } } },
    });
    expect(found?.members[0]?.provider.name).toBe('openai');
    expect(found?.pools[0]?.targets[0]?.provider.name).toBe('openai');
  });
});
