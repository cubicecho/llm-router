import { OPERATION_LIMIT_DEFAULTS } from '@cubicecho/server-kit/graphql';
import request from 'supertest';
import { Response } from 'undici';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { pools, providers, usage, workspaces } from '../../db/schema.ts';
import { fakeWatch, lanProvider } from '../../discovery/__tests__/lan-providers.ts';
import { createLanProviders } from '../../discovery/lan-providers.ts';
import { PoolBalancer } from '../../gateway/balancer.ts';
import type { UpstreamFetch } from '../../gateway/upstream-fetch.ts';
import { createApp } from '../../http/app.ts';

/** What a GraphQL answer carries. */
interface Answer {
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields its own operation asked for
  data?: any;
  errors?: { message: string; extensions?: { code?: string } }[];
}

const CREATE_PROVIDER = `mutation($values: CreateProviderInput!) {
  createProvider(values: $values) { id name apiKeySet }
}`;
const SET_KEY = `mutation($id: UUID!, $apiKey: String) { setProviderApiKey(id: $id, apiKey: $apiKey) { id apiKeySet } }`;

/** When the test balancer records an outcome. */
const CHECKED_AT = new Date('2026-12-01T12:00:00.000Z');

describe('/graphql', () => {
  let db: TestDb;
  let app: ReturnType<typeof createApp>;
  let balancer: PoolBalancer;
  /** The provider every test's stub answers for: it lists two models. */
  const fetch: UpstreamFetch = async () => Response.json({ data: [{ id: 'small' }, { id: 'large' }] });

  const run = async (query: string, variables: Record<string, unknown> = {}): Promise<Answer> =>
    (await request(app).post('/graphql').send({ query, variables })).body;
  const ok = async (query: string, variables?: Record<string, unknown>) => {
    const answer = await run(query, variables);
    expect(answer.errors).toBeUndefined();
    return answer.data;
  };
  const addProvider = async (name: string): Promise<string> => {
    const values = { name, baseUrl: `http://${name}.test/v1` };
    return (await ok(CREATE_PROVIDER, { values })).createProvider.id;
  };

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));

  beforeEach(async () => {
    await resetTestDb(db);
    balancer = new PoolBalancer(Math.random, () => CHECKED_AT);
    app = createApp({ db, fetch, balancer, appDistDir: '/nonexistent' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never serves a provider’s key, and writes it only through setProviderApiKey', async () => {
    const id = await addProvider('alpha');
    const { setProviderApiKey } = await ok(SET_KEY, { id, apiKey: 'sk-secret' });
    expect(setProviderApiKey).toEqual({ id, apiKeySet: true });
    expect((await db.query.providers.findFirst({ where: { id } }))?.apiKey).toBe('sk-secret');
    const updated = await ok(
      `mutation($id: UUID!) {
        updateProvider(where: { id: { eq: $id } }, set: { displayName: "Alpha" }) { displayName apiKeySet headers }
      }`,
      { id },
    );
    expect(updated.updateProvider).toEqual({ displayName: 'Alpha', apiKeySet: true, headers: {} });
    expect(JSON.stringify(updated)).not.toContain('sk-secret');
    const typed = await run('{ providers { apiKey } }');
    expect(typed.errors?.[0]?.message).toContain('apiKey');
    const filtered = await run(`{ providers(where: { apiKey: { eq: "sk-secret" } }) { id } }`);
    expect(filtered.errors).toBeDefined();
    expect(JSON.stringify(await ok('{ providers { id name apiKeySet baseUrl headers } }'))).not.toContain('sk-secret');
    expect((await ok(SET_KEY, { id, apiKey: null })).setProviderApiKey.apiKeySet).toBe(false);
  });

  it('refuses a provider name or URL the shared rules refuse', async () => {
    for (const values of [
      { name: 'Bad Name', baseUrl: 'http://ok.test/v1' },
      { name: 'ok', baseUrl: 'ftp://nope' },
    ]) {
      const answer = await run(CREATE_PROVIDER, { values });
      expect(answer.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    }
  });

  it('refuses a name that is taken as a conflict, not as an unexpected error', async () => {
    await addProvider('alpha');
    const answer = await run(CREATE_PROVIDER, { values: { name: 'alpha', baseUrl: 'http://other.test/v1' } });
    expect(answer.errors?.[0]).toMatchObject({
      message: 'A provider with that name already exists.',
      extensions: { code: 'CONFLICT' },
    });
  });

  it('replaces a workspace’s members and pools whole, and serves its path', async () => {
    const alpha = await addProvider('alpha');
    const beta = await addProvider('beta');
    const { createWorkspace: workspace } = await ok(
      `mutation { createWorkspace(values: { name: "Team", slug: "team" }) { id path } }`,
    );
    expect(workspace.path).toBe('/w/team/v1');
    const { createPool: pool } = await ok(`mutation { createPool(values: { name: "fast" }) { id } }`);
    const setMembers = `mutation($id: UUID!, $members: [MemberInput!]!) {
      setWorkspaceMembers(workspaceId: $id, members: $members) { members { provider { name } models } }
    }`;
    await ok(setMembers, {
      id: workspace.id,
      members: [{ providerId: alpha }, { providerId: beta, models: ['small'] }],
    });
    const { setWorkspaceMembers } = await ok(setMembers, {
      id: workspace.id,
      members: [{ providerId: beta, models: ['small'] }],
    });
    expect(setWorkspaceMembers.members).toEqual([{ provider: { name: 'beta' }, models: ['small'] }]);
    const { setWorkspacePools } = await ok(
      `mutation($id: UUID!, $pools: [UUID!]!) { setWorkspacePools(workspaceId: $id, poolIds: $pools) { pools { name } } }`,
      { id: workspace.id, pools: [pool.id] },
    );
    expect(setWorkspacePools.pools).toEqual([{ name: 'fast' }]);
    const { workspaceModels } = await ok(
      `query($id: UUID!) { workspaceModels(id: $id) { models { id } skipped { provider } } }`,
      {
        id: workspace.id,
      },
    );
    expect(workspaceModels).toEqual({ models: [{ id: 'beta/small' }], skipped: [] });
  });

  it('refuses a member that names no provider, and changes nothing', async () => {
    const { createWorkspace: workspace } = await ok(
      `mutation { createWorkspace(values: { name: "Team", slug: "team" }) { id } }`,
    );
    const answer = await run(
      `mutation($id: UUID!) { setWorkspaceMembers(workspaceId: $id, members: [{ providerId: "01900000-0000-7000-8000-000000000000" }]) { id } }`,
      { id: workspace.id },
    );
    expect(answer.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });

  it('keeps a pool’s targets in the order given, and reports each one’s load', async () => {
    const alpha = await addProvider('alpha');
    const { createPool: pool } = await ok(`mutation { createPool(values: { name: "fast" }) { id } }`);
    const targets = [
      { providerId: alpha, model: 'large' },
      { providerId: alpha, model: 'small' },
    ];
    await ok(
      `mutation($id: UUID!, $targets: [TargetInput!]!) { setPoolTargets(poolId: $id, targets: $targets) { id } }`,
      {
        id: pool.id,
        targets,
      },
    );
    const { poolLoad } = await ok(`query($id: UUID!) { poolLoad(id: $id) { provider model inFlight available } }`, {
      id: pool.id,
    });
    expect(poolLoad).toEqual([
      { provider: 'alpha', model: 'large', inFlight: 0, available: true },
      { provider: 'alpha', model: 'small', inFlight: 0, available: true },
    ]);
  });

  it('reports and resets usage, and serves no way to write it', async () => {
    const alpha = await addProvider('alpha');
    await db.insert(usage).values({ providerId: alpha, model: 'small', day: '2026-12-01', inputTokens: 5 });
    const { usageReport } = await ok(
      '{ usageReport { providers { name requests inputTokens models { upstreamId } } } }',
    );
    expect(usageReport.providers).toEqual([
      { name: 'alpha', requests: 1, inputTokens: 5, models: [{ upstreamId: 'small' }] },
    ]);
    expect((await run('mutation { createUsage(values: {}) { id } }')).errors).toBeDefined();
    expect((await ok('mutation { resetUsage }')).resetUsage).toBe(true);
    expect(await db.$count(usage)).toBe(0);
  });

  it('answers the router status and a provider’s models', async () => {
    const alpha = await addProvider('alpha');
    const { routerStatus, providerModels } = await ok(
      `query($id: UUID!) { routerStatus { providerCount } providerModels(id: $id) { models { id } } }`,
      { id: alpha },
    );
    expect(routerStatus).toEqual({ providerCount: 1 });
    expect(providerModels.models).toEqual([{ id: 'alpha/small' }, { id: 'alpha/large' }]);
  });

  it('answers lanDiscovery as off and empty unless the app is given a watch', async () => {
    const { lanDiscovery } = await ok('{ lanDiscovery { enabled providers { name } } }');
    expect(lanDiscovery).toEqual({ enabled: false, providers: [] });
  });

  it('offers what the LAN announces, without its own announcement', async () => {
    const fake = fakeWatch();
    const lanProviders = createLanProviders({
      isEnabled: true,
      ownName: 'LLM Router on nas',
      log: () => undefined,
      watch: fake.watch,
    });
    await lanProviders.start();
    const { onUp } = fake.handlers();
    onUp(lanProvider({ name: 'LLM Router on nas' }));
    onUp(lanProvider({ name: 'Agents on box', kind: 'agents', requiredHeaders: ['Authorization'], models: null }));
    app = createApp({ db, fetch, appDistDir: '/nonexistent', lanProviders });
    const { lanDiscovery } = await ok(
      '{ lanDiscovery { enabled providers { name host baseUrl kind requiredHeaders modelCount } } }',
    );
    expect(lanDiscovery).toEqual({
      enabled: true,
      providers: [
        {
          name: 'Agents on box',
          host: 'box.local',
          baseUrl: 'http://192.168.1.20:4000/v1',
          kind: 'AGENTS',
          requiredHeaders: ['Authorization'],
          modelCount: null,
        },
      ],
    });
    await lanProviders.stop();
  });

  it('refuses a list past the page-size cap', async () => {
    const answer = await run(`{ providers(limit: ${OPERATION_LIMIT_DEFAULTS.maxPageSize + 1}) { id } }`);
    expect(answer.errors).toBeDefined();
  });

  it('names a pool’s strategy and affinity in constant case, and stores the shared values', async () => {
    const { createPool } = await ok(
      `mutation { createPool(values: { name: "fast", strategy: ROUND_ROBIN, affinity: NONE }) { strategy affinity } }`,
    );
    expect(createPool).toEqual({ strategy: 'ROUND_ROBIN', affinity: 'NONE' });
    expect(await db.query.pools.findFirst()).toMatchObject({ strategy: 'round-robin', affinity: 'none' });
  });

  it('reports a target of a disabled provider as unavailable', async () => {
    const alpha = await addProvider('alpha');
    const { createPool: pool } = await ok(`mutation { createPool(values: { name: "fast" }) { id } }`);
    await ok(
      `mutation($id: UUID!, $targets: [TargetInput!]!) { setPoolTargets(poolId: $id, targets: $targets) { id } }`,
      {
        id: pool.id,
        targets: [{ providerId: alpha, model: 'small' }],
      },
    );
    await db.update(providers).set({ enabled: false });
    const { poolLoad } = await ok(`query($id: UUID!) { poolLoad(id: $id) { available unavailableReason } }`, {
      id: pool.id,
    });
    expect(poolLoad).toEqual([{ available: false, unavailableReason: 'Provider "alpha" is disabled' }]);
  });

  it('reports how the last request to each target went', async () => {
    const alpha = await addProvider('alpha');
    const { createPool: pool } = await ok(`mutation { createPool(values: { name: "fast" }) { id } }`);
    await ok(
      `mutation($id: UUID!, $targets: [TargetInput!]!) { setPoolTargets(poolId: $id, targets: $targets) { id } }`,
      {
        id: pool.id,
        targets: [
          { providerId: alpha, model: 'small' },
          { providerId: alpha, model: 'large' },
        ],
      },
    );
    balancer.recordOutcome(alpha, 'small', { ok: false, error: 'The provider answered 503' });
    const { poolLoad } = await ok(
      `query($id: UUID!) { poolLoad(id: $id) { model unavailableReason lastCheckedAt lastOk lastFailureAt lastFailure } }`,
      { id: pool.id },
    );
    expect(poolLoad).toEqual([
      {
        model: 'small',
        unavailableReason: null,
        lastCheckedAt: CHECKED_AT.toISOString(),
        lastOk: false,
        lastFailureAt: CHECKED_AT.toISOString(),
        lastFailure: 'The provider answered 503',
      },
      {
        model: 'large',
        unavailableReason: null,
        lastCheckedAt: null,
        lastOk: null,
        lastFailureAt: null,
        lastFailure: null,
      },
    ]);
  });

  it('takes a deleted provider out of workspaces and pools, and a deleted pool off workspaces', async () => {
    const alpha = await addProvider('alpha');
    const beta = await addProvider('beta');
    const { createWorkspace: workspace } = await ok(
      `mutation { createWorkspace(values: { name: "Team", slug: "team" }) { id } }`,
    );
    const { createPool: pool } = await ok(`mutation { createPool(values: { name: "fast" }) { id } }`);
    await ok(
      `mutation($id: UUID!, $members: [MemberInput!]!) { setWorkspaceMembers(workspaceId: $id, members: $members) { id } }`,
      {
        id: workspace.id,
        members: [{ providerId: alpha }, { providerId: beta }],
      },
    );
    await ok(`mutation($id: UUID!, $pools: [UUID!]!) { setWorkspacePools(workspaceId: $id, poolIds: $pools) { id } }`, {
      id: workspace.id,
      pools: [pool.id],
    });
    await ok(
      `mutation($id: UUID!, $targets: [TargetInput!]!) { setPoolTargets(poolId: $id, targets: $targets) { id } }`,
      {
        id: pool.id,
        targets: [
          { providerId: alpha, model: 'small' },
          { providerId: beta, model: 'large' },
        ],
      },
    );

    expect((await ok(`mutation { deleteProvider(where: { name: { eq: "beta" } }) { id } }`)).deleteProvider).toEqual({
      id: beta,
    });
    const afterProvider = await ok(`{
      workspace(where: { slug: { eq: "team" } }) { members { provider { name } } }
      pool(where: { name: { eq: "fast" } }) { targets { model } }
    }`);
    expect(afterProvider.workspace.members).toEqual([{ provider: { name: 'alpha' } }]);
    expect(afterProvider.pool.targets).toEqual([{ model: 'small' }]);

    await ok(`mutation { deletePool(where: { name: { eq: "fast" } }) { id } }`);
    const afterPool = await ok(`{ workspace(where: { slug: { eq: "team" } }) { pools { name } } }`);
    expect(afterPool.workspace.pools).toEqual([]);
  });

  it('keeps a workspace’s slug on a rename, and moves its path when the slug changes', async () => {
    await ok(`mutation { createWorkspace(values: { name: "Team", slug: "team" }) { id } }`);
    const renamed = await ok(
      `mutation { updateWorkspace(where: { slug: { eq: "team" } }, set: { name: "Research" }) { name slug path } }`,
    );
    expect(renamed.updateWorkspace).toEqual({ name: 'Research', slug: 'team', path: '/w/team/v1' });
    const moved = await ok(
      `mutation { updateWorkspace(where: { slug: { eq: "team" } }, set: { slug: "lab" }) { slug path } }`,
    );
    expect(moved.updateWorkspace).toEqual({ slug: 'lab', path: '/w/lab/v1' });
    expect(await db.$count(workspaces)).toBe(1);
  });

  it('keeps a workspace’s counts across a rename, reported under its slug', async () => {
    const alpha = await addProvider('alpha');
    const { createWorkspace: workspace } = await ok(
      `mutation { createWorkspace(values: { name: "Team", slug: "team" }) { id } }`,
    );
    await db.insert(usage).values({ providerId: alpha, workspaceId: workspace.id, model: 'small', day: '2026-12-01' });
    await ok(`mutation { updateWorkspace(where: { slug: { eq: "team" } }, set: { name: "Research" }) { id } }`);
    const { usageReport } = await ok('{ usageReport { workspaces { name requests } } }');
    expect(usageReport.workspaces).toEqual([{ name: 'team', requests: 1 }]);
  });

  it('names each usage summary and model by id beside its name, and reports pools', async () => {
    const alpha = await addProvider('alpha');
    const { createWorkspace: workspace } = await ok(
      `mutation { createWorkspace(values: { name: "Team", slug: "team" }) { id } }`,
    );
    const [pool] = await db.insert(pools).values({ name: 'fast' }).returning();
    await db.insert(usage).values({
      providerId: alpha,
      workspaceId: workspace.id,
      poolId: pool?.id,
      model: 'small',
      day: '2026-12-01',
    });
    const { usageReport } = await ok(`{ usageReport {
      providers { id name models { providerId upstreamId } }
      workspaces { id name models { providerId provider } }
      pools { id name requests models { providerId provider upstreamId } }
    } }`);
    expect(usageReport).toEqual({
      providers: [{ id: alpha, name: 'alpha', models: [{ providerId: alpha, upstreamId: 'small' }] }],
      workspaces: [{ id: workspace.id, name: 'team', models: [{ providerId: alpha, provider: 'alpha' }] }],
      pools: [
        {
          id: pool?.id,
          name: 'fast',
          requests: 1,
          models: [{ providerId: alpha, provider: 'alpha', upstreamId: 'small' }],
        },
      ],
    });
  });
});
