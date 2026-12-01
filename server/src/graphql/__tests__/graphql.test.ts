import { OPERATION_LIMIT_DEFAULTS } from '@cubicecho/server-kit/graphql';
import request from 'supertest';
import { Response } from 'undici';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { usage } from '../../db/schema.ts';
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

describe('/graphql', () => {
  let db: TestDb;
  let app: ReturnType<typeof createApp>;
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
    vi.stubEnv('LLM_ROUTER_TOKEN', '');
    app = createApp({ db, fetch, appDistDir: '/nonexistent' });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('never serves a provider’s key, and writes it only through setProviderApiKey', async () => {
    const id = await addProvider('alpha');
    const { setProviderApiKey } = await ok(SET_KEY, { id, apiKey: 'sk-secret' });
    expect(setProviderApiKey).toEqual({ id, apiKeySet: true });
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
      `query($id: UUID!) { routerStatus { providerCount authEnabled } providerModels(id: $id) { models { id } } }`,
      { id: alpha },
    );
    expect(routerStatus).toEqual({ providerCount: 1, authEnabled: false });
    expect(providerModels.models).toEqual([{ id: 'alpha/small' }, { id: 'alpha/large' }]);
  });

  it('refuses a list past the page-size cap', async () => {
    const answer = await run(`{ providers(limit: ${OPERATION_LIMIT_DEFAULTS.maxPageSize + 1}) { id } }`);
    expect(answer.errors).toBeDefined();
  });

  it('needs the token when one is set, like /api', async () => {
    vi.stubEnv('LLM_ROUTER_TOKEN', 'test-token');
    const refused = await request(app).post('/graphql').send({ query: '{ routerStatus { version } }' });
    expect(refused.status).toBe(401);
    const allowed = await request(app)
      .post('/graphql')
      .set('Authorization', 'Bearer test-token')
      .send({ query: '{ routerStatus { version } }' });
    expect(allowed.body.data.routerStatus.version).toEqual(expect.any(String));
  });
});
