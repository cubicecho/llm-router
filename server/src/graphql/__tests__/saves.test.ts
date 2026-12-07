import { ErrorCode } from '@cubicecho/server-kit/graphql';
import request from 'supertest';
import { Response } from 'undici';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { pools, poolTargets, providers, workspaceMembers, workspacePools, workspaces } from '../../db/schema.ts';
import type { UpstreamFetch } from '../../gateway/upstream-fetch.ts';
import { createApp } from '../../http/app.ts';

/** What a GraphQL answer carries. */
interface Answer {
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its own operation asked for
  data?: any;
  errors?: { message: string; extensions?: { code?: string } }[];
}

const SAVE_PROVIDER = `mutation($name: String, $values: SaveProviderInput!, $apiKey: String) {
  saveProvider(name: $name, values: $values, apiKey: $apiKey) { id name displayName baseUrl apiKeySet }
}`;
const SAVE_WORKSPACE = `mutation($slug: String, $values: SaveWorkspaceInput!, $members: [SaveMemberInput!], $pools: [String!]) {
  saveWorkspace(slug: $slug, values: $values, members: $members, pools: $pools) {
    name slug path
    members(orderBy: { provider: { name: { direction: asc, priority: 0 } } }) { enabled models provider { name } }
    pools { name }
  }
}`;
const SAVE_POOL = `mutation($name: String, $values: SavePoolInput!, $targets: [SaveTargetInput!]) {
  savePool(name: $name, values: $values, targets: $targets) {
    name strategy maxLoadFactor
    targets(orderBy: { position: { direction: asc, priority: 0 } }) { model provider { name } }
  }
}`;

describe('the save mutations and the by-name reads', () => {
  let db: TestDb;
  let app: ReturnType<typeof createApp>;
  const fetch: UpstreamFetch = async () => Response.json({ data: [] });

  const run = async (query: string, variables: Record<string, unknown> = {}): Promise<Answer> =>
    (await request(app).post('/graphql').send({ query, variables })).body;
  const ok = async (query: string, variables?: Record<string, unknown>) => {
    const answer = await run(query, variables);
    expect(answer.errors).toBeUndefined();
    return answer.data;
  };
  const refused = async (query: string, variables: Record<string, unknown>) => {
    const answer = await run(query, variables);
    expect(answer.data?.saveProvider ?? answer.data?.saveWorkspace ?? answer.data?.savePool ?? null).toBeNull();
    return answer.errors?.[0]?.extensions?.code;
  };
  const addProvider = async (name: string) =>
    ok(SAVE_PROVIDER, { values: { name, baseUrl: `http://${name}.test/v1` } });

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));
  beforeEach(async () => {
    await resetTestDb(db);
    app = createApp({ db, fetch, appDistDir: '/nonexistent' });
  });

  describe('saveProvider', () => {
    it('creates a provider with its key, and never serves the key', async () => {
      const answer = await run(SAVE_PROVIDER, {
        values: { name: 'alpha', baseUrl: 'http://alpha.test/v1' },
        apiKey: 'sk-secret',
      });
      expect(answer.errors).toBeUndefined();
      expect(answer.data.saveProvider).toMatchObject({ name: 'alpha', apiKeySet: true });
      expect(JSON.stringify(answer)).not.toContain('sk-secret');
      expect((await db.query.providers.findFirst())?.apiKey).toBe('sk-secret');
    });

    it('keeps the key when apiKey is left out, and removes it when empty or null', async () => {
      await ok(SAVE_PROVIDER, { values: { name: 'alpha', baseUrl: 'http://alpha.test/v1' }, apiKey: 'sk-1' });
      const renamed = await ok(SAVE_PROVIDER, { name: 'alpha', values: { displayName: 'Alpha' } });
      expect(renamed.saveProvider).toMatchObject({ displayName: 'Alpha', apiKeySet: true });
      expect((await ok(SAVE_PROVIDER, { name: 'alpha', values: {}, apiKey: '' })).saveProvider.apiKeySet).toBe(false);
      await ok(SAVE_PROVIDER, { name: 'alpha', values: {}, apiKey: 'sk-2' });
      expect((await ok(SAVE_PROVIDER, { name: 'alpha', values: {}, apiKey: null })).saveProvider.apiKeySet).toBe(false);
      expect((await db.query.providers.findFirst())?.apiKey).toBeNull();
    });

    it('clears a nullable column sent as null', async () => {
      await ok(SAVE_PROVIDER, { values: { name: 'alpha', baseUrl: 'http://alpha.test/v1', displayName: 'Alpha' } });
      const { saveProvider } = await ok(SAVE_PROVIDER, { name: 'alpha', values: { displayName: null } });
      expect(saveProvider.displayName).toBeNull();
    });

    it('refuses a bad change, and leaves the provider and its key as they were', async () => {
      await ok(SAVE_PROVIDER, { values: { name: 'alpha', baseUrl: 'http://alpha.test/v1' }, apiKey: 'sk-1' });
      const code = await refused(SAVE_PROVIDER, { name: 'alpha', values: { baseUrl: 'ftp://nope' }, apiKey: 'sk-2' });
      expect(code).toBe(ErrorCode.BadUserInput);
      expect(await db.query.providers.findFirst()).toMatchObject({ baseUrl: 'http://alpha.test/v1', apiKey: 'sk-1' });
    });

    it('refuses a new provider without a base URL, a taken name, and an unknown one', async () => {
      expect(await refused(SAVE_PROVIDER, { values: { name: 'alpha' } })).toBe(ErrorCode.BadUserInput);
      await addProvider('alpha');
      expect(await refused(SAVE_PROVIDER, { values: { name: 'alpha', baseUrl: 'http://a.test/v1' } })).toBe(
        ErrorCode.Conflict,
      );
      expect(await refused(SAVE_PROVIDER, { name: 'nobody', values: { enabled: false } })).toBe(ErrorCode.NotFound);
      expect(await db.$count(providers)).toBe(1);
    });
  });

  describe('saveWorkspace', () => {
    it('creates a workspace with its members and pools in one request', async () => {
      await addProvider('alpha');
      await addProvider('beta');
      await ok(SAVE_POOL, { values: { name: 'fast' } });
      const { saveWorkspace } = await ok(SAVE_WORKSPACE, {
        values: { name: 'Team', slug: 'team' },
        members: [{ provider: 'beta', models: ['small'] }, { provider: 'alpha' }],
        pools: ['fast'],
      });
      expect(saveWorkspace).toEqual({
        name: 'Team',
        slug: 'team',
        path: '/w/team/v1',
        members: [
          { enabled: true, models: null, provider: { name: 'alpha' } },
          { enabled: true, models: ['small'], provider: { name: 'beta' } },
        ],
        pools: [{ name: 'fast' }],
      });
    });

    it('keeps the slug on a rename, and the members and pools it is not given', async () => {
      await addProvider('alpha');
      await ok(SAVE_WORKSPACE, { values: { name: 'Team', slug: 'team' }, members: [{ provider: 'alpha' }] });
      const { saveWorkspace } = await ok(SAVE_WORKSPACE, { slug: 'team', values: { name: 'Research' } });
      expect(saveWorkspace).toMatchObject({ name: 'Research', slug: 'team', path: '/w/team/v1' });
      expect(saveWorkspace.members).toHaveLength(1);
      const moved = await ok(SAVE_WORKSPACE, { slug: 'team', values: { slug: 'lab' }, members: [] });
      expect(moved.saveWorkspace).toMatchObject({ slug: 'lab', members: [] });
    });

    it('creates nothing when a member names no provider', async () => {
      const code = await refused(SAVE_WORKSPACE, {
        values: { name: 'Team', slug: 'team' },
        members: [{ provider: 'nobody' }],
      });
      expect(code).toBe(ErrorCode.BadUserInput);
      expect(await db.$count(workspaces)).toBe(0);
    });

    it('leaves the workspace, its members and its pools unchanged when a later part fails', async () => {
      await addProvider('alpha');
      await addProvider('beta');
      await ok(SAVE_POOL, { values: { name: 'fast' } });
      await ok(SAVE_WORKSPACE, {
        values: { name: 'Team', slug: 'team' },
        members: [{ provider: 'alpha' }],
        pools: ['fast'],
      });
      const badMember = await refused(SAVE_WORKSPACE, {
        slug: 'team',
        values: { name: 'Renamed', slug: 'moved' },
        members: [{ provider: 'beta' }, { provider: 'nobody' }],
      });
      expect(badMember).toBe(ErrorCode.BadUserInput);
      const badPool = await refused(SAVE_WORKSPACE, {
        slug: 'team',
        values: { name: 'Renamed' },
        members: [{ provider: 'beta' }],
        pools: ['nothing'],
      });
      expect(badPool).toBe(ErrorCode.BadUserInput);
      const twice = await refused(SAVE_WORKSPACE, {
        slug: 'team',
        values: { name: 'Renamed' },
        members: [{ provider: 'beta' }, { provider: 'beta' }],
      });
      expect(twice).toBe(ErrorCode.Conflict);
      expect(await db.query.workspaces.findMany()).toMatchObject([{ name: 'Team', slug: 'team' }]);
      const members = await db.query.workspaceMembers.findMany({ with: { provider: true } });
      expect(members.map((member) => member.provider.name)).toEqual(['alpha']);
      expect(await db.$count(workspacePools)).toBe(1);
    });

    it('refuses a slug that is taken as a conflict, changing nothing', async () => {
      await ok(SAVE_WORKSPACE, { values: { name: 'One', slug: 'one' } });
      await ok(SAVE_WORKSPACE, { values: { name: 'Two', slug: 'two' } });
      expect(await refused(SAVE_WORKSPACE, { slug: 'two', values: { slug: 'one' }, members: [] })).toBe(
        ErrorCode.Conflict,
      );
      expect((await db.query.workspaces.findMany({ orderBy: { slug: 'asc' } })).map((row) => row.slug)).toEqual([
        'one',
        'two',
      ]);
      expect(await db.$count(workspaceMembers)).toBe(0);
    });
  });

  describe('savePool', () => {
    it('creates a pool with its targets in order, storing the shared enum values', async () => {
      await addProvider('alpha');
      await addProvider('beta');
      const { savePool } = await ok(SAVE_POOL, {
        values: { name: 'fast', strategy: 'ROUND_ROBIN', maxLoadFactor: 1.5 },
        targets: [
          { provider: 'beta', model: 'large' },
          { provider: 'alpha', model: 'small' },
        ],
      });
      expect(savePool).toEqual({
        name: 'fast',
        strategy: 'ROUND_ROBIN',
        maxLoadFactor: 1.5,
        targets: [
          { model: 'large', provider: { name: 'beta' } },
          { model: 'small', provider: { name: 'alpha' } },
        ],
      });
      expect(await db.query.pools.findFirst()).toMatchObject({ strategy: 'round-robin' });
    });

    it('creates no pool when a target is invalid', async () => {
      await addProvider('alpha');
      for (const targets of [[{ provider: 'nobody', model: 'small' }], [{ provider: 'alpha', model: '' }]]) {
        expect(await refused(SAVE_POOL, { values: { name: 'fast' }, targets })).toBe(ErrorCode.BadUserInput);
      }
      expect(await db.$count(pools)).toBe(0);
      expect(await db.$count(poolTargets)).toBe(0);
    });

    it('leaves the pool and its targets unchanged when a target is invalid, and turns bounded load off on null', async () => {
      await addProvider('alpha');
      await ok(SAVE_POOL, {
        values: { name: 'fast', maxLoadFactor: 1.5 },
        targets: [{ provider: 'alpha', model: 'small' }],
      });
      const code = await refused(SAVE_POOL, {
        name: 'fast',
        values: { name: 'renamed', maxLoadFactor: null },
        targets: [{ provider: 'nobody', model: 'large' }],
      });
      expect(code).toBe(ErrorCode.BadUserInput);
      expect(await db.query.pools.findMany()).toMatchObject([{ name: 'fast', maxLoadFactor: 1.5 }]);
      expect((await db.query.poolTargets.findMany()).map((target) => target.model)).toEqual(['small']);
      const { savePool } = await ok(SAVE_POOL, { name: 'fast', values: { maxLoadFactor: null } });
      expect(savePool).toMatchObject({ maxLoadFactor: null, targets: [{ model: 'small' }] });
    });
  });

  describe('the by-name reads', () => {
    it('reads a provider’s models, a workspace’s models and a pool’s load by name, as by id', async () => {
      const { saveProvider } = await addProvider('alpha');
      await ok(SAVE_WORKSPACE, { values: { name: 'Team', slug: 'team' }, members: [{ provider: 'alpha' }] });
      await ok(SAVE_POOL, { values: { name: 'fast' }, targets: [{ provider: 'alpha', model: 'small' }] });
      const byName = await ok(`{
        providerModels(name: "alpha") { skipped { provider } }
        workspaceModels(slug: "team") { skipped { provider } }
        poolLoad(name: "fast") { provider model }
      }`);
      expect(byName).toEqual({
        providerModels: { skipped: [] },
        workspaceModels: { skipped: [] },
        poolLoad: [{ provider: 'alpha', model: 'small' }],
      });
      const byId = await ok(`query($id: UUID!) { providerModels(id: $id) { skipped { provider } } }`, {
        id: saveProvider.id,
      });
      expect(byId.providerModels).toEqual({ skipped: [] });
    });

    it('refuses a read that names its row both ways or neither, and answers NOT_FOUND for no such name', async () => {
      const { saveProvider } = await addProvider('alpha');
      const both = await run(`query($id: UUID!) { providerModels(id: $id, name: "alpha") { skipped { provider } } }`, {
        id: saveProvider.id,
      });
      expect(both.errors?.[0]?.extensions?.code).toBe(ErrorCode.BadUserInput);
      expect((await run('{ poolLoad { model } }')).errors?.[0]?.extensions?.code).toBe(ErrorCode.BadUserInput);
      const missing = await run('{ workspaceModels(slug: "nowhere") { skipped { provider } } }');
      expect(missing.errors?.[0]?.extensions?.code).toBe(ErrorCode.NotFound);
    });
  });
});
