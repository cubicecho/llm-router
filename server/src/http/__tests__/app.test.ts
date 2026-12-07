import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ErrorCode, poolConfigSchema, providerConfigSchema, slugify, workspaceConfigSchema } from '@llm-router/shared';
import { eq } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { fetch } from 'undici';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { savePool, saveProvider, saveWorkspace } from '../../config/writes.ts';
import { SERVER_VERSION } from '../../core/version.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { providers, workspaces } from '../../db/schema.ts';
import { ModelCatalog } from '../../gateway/models.ts';
import type { UpstreamFetch } from '../../gateway/upstream-fetch.ts';
import { localDay } from '../../usage/day.ts';
import { UsageLog } from '../../usage/log.ts';
import { readUsage } from '../../usage/summary.ts';
import { createApp } from '../app.ts';

/** What a stub provider saw of one request. */
interface SeenRequest {
  path: string;
  authorization: string | undefined;
  extra: string | undefined;
  body: unknown;
}

/** A stand-in OpenAI-compatible provider on a loopback port. */
interface StubProvider {
  baseUrl: string;
  seen: SeenRequest[];
  close: () => Promise<void>;
}

/** The window every stub provider says on `/props` that it serves its models in. */
const SERVED_WINDOW = 8192;

/**
 * Starts a provider that lists `models`, answers chat completions (streamed when asked) and, at its root, `/props`.
 *
 * @param models - The ids it lists.
 * @param [ownedBy] - The `owned_by` of each; `llamacpp` makes it look like llama.cpp's server.
 */
async function startProvider(models: string[], ownedBy = 'stub'): Promise<StubProvider> {
  const seen: SeenRequest[] = [];
  const upstream = express();
  upstream.use(express.json());
  upstream.use((req, _res, next) => {
    seen.push({
      path: req.originalUrl,
      authorization: req.get('authorization'),
      extra: req.get('x-extra'),
      body: req.body,
    });
    next();
  });
  upstream.get('/v1/models', (_req, res) => {
    res.json({ object: 'list', data: models.map((id) => ({ id, object: 'model', created: 7, owned_by: ownedBy })) });
  });
  upstream.get('/props', (req, res) => {
    res.json({ model_alias: req.query.model, default_generation_settings: { n_ctx: SERVED_WINDOW } });
  });
  upstream.post('/v1/chat/completions', (req, res) => {
    if (req.body.model === 'broken') {
      res.status(429).json({ error: { message: 'slow down', type: 'rate_limit_error', param: null, code: 'rate' } });
      return;
    }
    if (req.body.stream === true) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write(`data: ${JSON.stringify({ model: req.body.model, delta: 'a' })}\n\n`);
      if (req.body.stream_options?.include_usage === true) {
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`);
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.json({
      model: req.body.model,
      choices: [{ message: { role: 'assistant', content: 'hi' } }],
      usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
    });
  });
  upstream.post('/v1/embeddings', (req, res) => {
    res.json({ model: req.body.model, data: [], usage: { prompt_tokens: 4, total_tokens: 4 } });
  });
  const server: Server = createServer(upstream);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    seen,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

describe('LLM Router', () => {
  let dataDir: string;
  let db: TestDb;
  let usage: UsageLog;
  let app: ReturnType<typeof createApp>;
  let alpha: StubProvider;
  let beta: StubProvider;

  const upstreamFetch: UpstreamFetch = (url, init) => fetch(url, init);
  const build = (fetchImpl: UpstreamFetch = upstreamFetch, responseTimeoutMs?: number) =>
    createApp({
      db,
      usage,
      ...(responseTimeoutMs === undefined ? {} : { responseTimeoutMs }),
      fetch: fetchImpl,
      catalog: new ModelCatalog(fetchImpl, { modelListTimeoutMs: 500 }),
      appDistDir: path.join(dataDir, 'no-such-dist'),
    });
  const addProvider = (config: Record<string, unknown>) => saveProvider(db, providerConfigSchema.parse(config));
  const addWorkspace = (config: { name: string } & Record<string, unknown>) =>
    saveWorkspace(db, workspaceConfigSchema.parse({ slug: slugify(config.name), ...config }));
  const addPool = (config: Record<string, unknown>) => savePool(db, poolConfigSchema.parse(config));
  /** Changes a provider's columns as an edit in the UI does, which also makes its cached listing stale. */
  const changeProvider = (name: string, set: { enabled?: boolean; description?: string }) =>
    db
      .update(providers)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(providers.name, name));
  /** Sends one GraphQL operation. */
  const gql = async (query: string, variables: Record<string, unknown> = {}) =>
    (await request(app).post('/graphql').send({ query, variables })).body;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));

  beforeEach(async () => {
    await resetTestDb(db);
    usage = new UsageLog(db);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    dataDir = await mkdtemp(path.join(tmpdir(), 'llm-router-'));
    alpha = await startProvider(['small', 'large', 'broken']);
    beta = await startProvider(['org/embed']);
    app = build();
  });

  afterEach(async () => {
    await alpha.close();
    await beta.close();
    await usage.settle();
    await rm(dataDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe('origin and health', () => {
    it('answers /healthz', async () => {
      const res = await request(app).get('/healthz');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, version: SERVER_VERSION });
    });

    it('answers /healthz with a 503 when Postgres does not answer, and does not say why', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const closed = await createTestDb();
      const brokenApp = createApp({ db: closed, fetch: upstreamFetch, appDistDir: path.join(dataDir, 'none') });
      await closeTestDb(closed);
      const res = await request(brokenApp).get('/healthz');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ ok: false, version: SERVER_VERSION });
    });

    it('refuses a browser origin that is not allowed on /v1', async () => {
      const res = await request(app).get('/v1/models').set('Origin', 'https://evil.example');
      expect(res.status).toBe(403);
      expect(res.body.error.type).toBe('permission_error');
    });

    it.each(['/w/default/v1/models', '/props', '/w/default/props'])(
      "refuses a browser origin that is not allowed on %s in OpenAI's envelope",
      async (path) => {
        const res = await request(app).get(path).set('Origin', 'https://evil.example');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({
          error: {
            message: 'Origin "https://evil.example" is not allowed',
            type: 'permission_error',
            param: null,
            code: 'forbidden',
          },
        });
      },
    );

    it('refuses a browser origin that is not allowed on /graphql as { error, code }', async () => {
      const res = await request(app)
        .post('/graphql')
        .set('Origin', 'https://evil.example')
        .send({ query: '{ __typename }' });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Origin "https://evil.example" is not allowed', code: 'FORBIDDEN' });
    });

    it('lets a loopback browser origin through to /graphql', async () => {
      const res = await request(app)
        .post('/graphql')
        .set('Origin', 'http://localhost:3000')
        .send({ query: '{ __typename }' });
      expect(res.status).toBe(200);
    });
  });

  describe('providers', () => {
    const PROVIDER_MODELS = `query($id: UUID!) {
      providerModels(id: $id) { models { id provider upstreamId } skipped { provider error } }
    }`;
    const idOf = async (name: string) => (await db.query.providers.findFirst({ where: { name } }))?.id;

    it('lists a provider’s models on /graphql, sending its key and headers upstream', async () => {
      await addProvider({ name: 'alpha', baseUrl: alpha.baseUrl, apiKey: 'sk-secret', headers: { 'X-Extra': 'yes' } });
      const answer = await gql(PROVIDER_MODELS, { id: await idOf('alpha') });
      expect(answer.data.providerModels.models).toContainEqual({
        id: 'alpha/small',
        provider: 'alpha',
        upstreamId: 'small',
      });
      expect(alpha.seen[0]).toMatchObject({ path: '/v1/models', authorization: 'Bearer sk-secret', extra: 'yes' });
      expect(JSON.stringify(answer)).not.toContain('sk-secret');
    });

    it('names an unreachable provider under skipped, with why', async () => {
      await addProvider({ name: 'dead', baseUrl: 'http://127.0.0.1:1/v1' });
      const answer = await gql(PROVIDER_MODELS, { id: await idOf('dead') });
      expect(answer.errors).toBeUndefined();
      expect(answer.data.providerModels.models).toEqual([]);
      expect(answer.data.providerModels.skipped).toEqual([{ provider: 'dead', error: expect.any(String) }]);
    });
  });

  describe('pools', () => {
    beforeEach(async () => {
      await addProvider({ name: 'alpha', baseUrl: alpha.baseUrl });
      await addProvider({ name: 'beta', baseUrl: beta.baseUrl });
    });

    it('forwards a request for a pool to its target, through a workspace that serves it', async () => {
      await addPool({ name: 'shared', targets: [{ provider: 'alpha', model: 'small' }] });
      await addWorkspace({ name: 'Team', pools: ['shared'] });

      const res = await request(app)
        .post('/w/team/v1/chat/completions')
        .send({
          model: 'shared',
          messages: [{ role: 'user', content: 'hi' }],
        });
      expect(res.status).toBe(200);
      expect(alpha.seen.at(-1)?.body).toMatchObject({ model: 'small' });
    });
  });

  describe('model listing', () => {
    beforeEach(async () => {
      await addProvider({ name: 'alpha', baseUrl: alpha.baseUrl });
      await addProvider({ name: 'beta', baseUrl: beta.baseUrl });
    });

    it('merges every enabled provider on /v1/models, with prefixed ids', async () => {
      const res = await request(app).get('/v1/models');
      expect(res.status).toBe(200);
      expect(res.body.object).toBe('list');
      expect(res.body.data.map((model: { id: string }) => model.id)).toEqual([
        'alpha/small',
        'alpha/large',
        'alpha/broken',
        'beta/org/embed',
      ]);
      expect(res.body.data[0]).toEqual({ id: 'alpha/small', object: 'model', created: 7, owned_by: 'alpha' });
    });

    it('leaves a disabled provider out', async () => {
      await changeProvider('beta', { enabled: false });
      const res = await request(app).get('/v1/models');
      expect(res.body.data.map((model: { id: string }) => model.id)).not.toContain('beta/org/embed');
    });

    it('lists only a workspace’s members, filtered by each allowlist', async () => {
      await addWorkspace({ name: 'team', members: { alpha: { models: ['small'] }, beta: {} } });
      const res = await request(app).get('/w/team/v1/models');
      expect(res.body.data.map((model: { id: string }) => model.id)).toEqual(['alpha/small', 'beta/org/embed']);

      const one = await request(app).get('/w/team/v1/models/beta/org/embed');
      expect(one.body).toMatchObject({ id: 'beta/org/embed', owned_by: 'beta' });
      const hidden = await request(app).get('/w/team/v1/models/alpha/large');
      expect(hidden.status).toBe(404);
      expect(hidden.body.error.code).toBe('model_not_found');
    });

    it('skips a member that cannot be listed, and says so on /graphql', async () => {
      await addProvider({ name: 'dead', baseUrl: 'http://127.0.0.1:1/v1' });
      await addWorkspace({ name: 'team', members: { dead: {}, beta: {} } });
      const res = await request(app).get('/w/team/v1/models');
      expect(res.status).toBe(200);
      expect(res.body.data.map((model: { id: string }) => model.id)).toEqual(['beta/org/embed']);

      const team = await db.query.workspaces.findFirst({ where: { slug: 'team' } });
      const answer = await gql(
        'query($id: UUID!) { workspaceModels(id: $id) { models { id provider upstreamId } skipped { provider } } }',
        { id: team?.id },
      );
      const { models, skipped } = answer.data.workspaceModels;
      expect(models).toEqual([{ id: 'beta/org/embed', provider: 'beta', upstreamId: 'org/embed' }]);
      expect(skipped).toEqual([{ provider: 'dead' }]);
    });

    it('answers 404 for an unknown or disabled workspace', async () => {
      expect((await request(app).get('/w/nope/v1/models')).status).toBe(404);
      await addWorkspace({ name: 'off', enabled: false });
      const res = await request(app).get('/w/off/v1/models');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    });

    it('lists a pool first, under its own name, on /v1 and on a workspace that serves it', async () => {
      await savePool(
        db,
        poolConfigSchema.parse({ name: 'shared', targets: [{ provider: 'beta', model: 'org/embed' }] }),
      );
      await saveWorkspace(db, workspaceConfigSchema.parse({ name: 'team', slug: 'team', pools: ['shared'] }));

      const global = await request(app).get('/v1/models');
      expect(global.body.data[0]).toEqual({ id: 'shared', object: 'model', created: 0, owned_by: 'pool' });
      const team = await request(app).get('/w/team/v1/models');
      expect(team.body.data.map((model: { id: string }) => model.id)).toEqual(['shared']);
      const one = await request(app).get('/w/team/v1/models/shared');
      expect(one.body).toMatchObject({ id: 'shared', owned_by: 'pool' });
    });

    it('leaves out a pool whose targets all have a disabled provider', async () => {
      await savePool(
        db,
        poolConfigSchema.parse({ name: 'shared', targets: [{ provider: 'beta', model: 'org/embed' }] }),
      );
      await changeProvider('beta', { enabled: false });

      const res = await request(app).get('/v1/models');
      expect(res.body.data.map((model: { id: string }) => model.id)).not.toContain('shared');
    });

    it('reuses a listing until the provider changes', async () => {
      await request(app).get('/v1/models');
      await request(app).get('/v1/models');
      expect(alpha.seen.filter((seen) => seen.path === '/v1/models')).toHaveLength(1);
      await changeProvider('alpha', { description: 'changed' });
      await request(app).get('/v1/models');
      expect(alpha.seen.filter((seen) => seen.path === '/v1/models')).toHaveLength(2);
    });
  });

  describe('llama.cpp /props', () => {
    let llama: StubProvider;

    beforeEach(async () => {
      llama = await startProvider(['qwen'], 'llamacpp');
      await addProvider({ name: 'alpha', baseUrl: alpha.baseUrl, apiKey: 'sk-alpha' });
      await addProvider({ name: 'llama', baseUrl: llama.baseUrl });
      await addWorkspace({ name: 'team', members: { alpha: { models: ['small'] } } });
    });

    afterEach(async () => {
      await llama.close();
    });

    it('lists a llama.cpp model with the window it is served in, and asks no other provider', async () => {
      const res = await request(app).get('/v1/models');
      const byId = new Map(res.body.data.map((model: { id: string }) => [model.id, model]));
      expect(byId.get('llama/qwen')).toMatchObject({ context_length: SERVED_WINDOW, owned_by: 'llama' });
      expect(byId.get('alpha/small')).not.toHaveProperty('context_length');
      expect(llama.seen.map((seen) => seen.path)).toEqual(['/v1/models', '/props?model=qwen']);
      expect(alpha.seen.map((seen) => seen.path)).toEqual(['/v1/models']);
    });

    it('forwards /props to the provider of the model it names, under the provider’s own id and key', async () => {
      const res = await request(app).get('/props?model=alpha/small');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ model_alias: 'small', default_generation_settings: { n_ctx: SERVED_WINDOW } });
      expect(alpha.seen.at(-1)).toMatchObject({ path: '/props?model=small', authorization: 'Bearer sk-alpha' });

      const inWorkspace = await request(app).get('/w/team/props?model=alpha/small');
      expect(inWorkspace.body.model_alias).toBe('small');
    });

    it('answers /props for a model outside the scope, or none, in the OpenAI envelope', async () => {
      const outside = await request(app).get('/w/team/props?model=llama/qwen');
      expect(outside.status).toBe(404);
      expect(outside.body.error.code).toBe('model_not_found');
      const missing = await request(app).get('/props');
      expect(missing.status).toBe(400);
      expect(missing.body.error.type).toBe('invalid_request_error');
      const unknown = await request(app).get('/w/nope/props?model=alpha/small');
      expect(unknown.status).toBe(404);
    });
  });

  describe('the web UI', () => {
    beforeEach(async () => {
      const appDistDir = path.join(dataDir, 'dist');
      await mkdir(appDistDir);
      await writeFile(path.join(appDistDir, 'index.html'), '<!doctype html><title>llm-router</title>');
      app = createApp({ db, fetch: upstreamFetch, appDistDir });
    });

    it('is served for its own routes', async () => {
      for (const url of ['/', '/workspaces', '/workspaces/team', '/providers/alpha']) {
        const res = await request(app).get(url);
        expect(res.status).toBe(200);
        expect(res.text).toContain('<title>llm-router</title>');
      }
    });

    it('is never served for a miss under an API path, which is a JSON 404', async () => {
      const cases = [
        '/props?model=nope/x',
        '/graphql/nope',
        '/v1/nope',
        '/w/team/nope',
        '/w/team/v1/nope',
        '/healthz/x',
      ];
      for (const url of cases) {
        const res = await request(app).get(url);
        expect(res.status, url).toBe(404);
        expect(res.headers['content-type'], url).toContain('application/json');
      }
      const workspaceMiss = await request(app).post('/w/team/nope');
      expect(workspaceMiss.body.error).toMatchObject({ type: 'invalid_request_error', code: 'not_found' });
      const graphqlMiss = await request(app).get('/graphql/nope');
      expect(graphqlMiss.body.code).toBe(ErrorCode.NotFound);
    });
  });

  describe('proxying', () => {
    beforeEach(async () => {
      await addProvider({ name: 'alpha', baseUrl: alpha.baseUrl, apiKey: 'sk-alpha' });
      await addProvider({ name: 'beta', baseUrl: beta.baseUrl });
      await addWorkspace({ name: 'team', members: { alpha: { models: ['small', 'broken'] } } });
    });

    it('forwards a chat completion with the upstream id and the provider key', async () => {
      const res = await request(app)
        .post('/v1/chat/completions?trace=1')
        .send({
          model: 'alpha/large',
          messages: [{ role: 'user', content: 'hi' }],
        });
      expect(res.status).toBe(200);
      expect(res.body.model).toBe('large');
      const sent = alpha.seen.at(-1);
      expect(sent).toMatchObject({ path: '/v1/chat/completions?trace=1', authorization: 'Bearer sk-alpha' });
      expect(sent?.body).toEqual({ model: 'large', messages: [{ role: 'user', content: 'hi' }] });
    });

    it('passes a stream through', async () => {
      const res = await request(app).post('/w/team/v1/chat/completions').send({
        model: 'alpha/small',
        stream: true,
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.text).toBe(
        'data: {"model":"small","delta":"a"}\n\n' +
          'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n' +
          'data: [DONE]\n\n',
      );
      expect(alpha.seen.at(-1)?.body).toMatchObject({ stream_options: { include_usage: true } });
    });

    it('leaves a stream’s usage choice alone when the client made one', async () => {
      const res = await request(app)
        .post('/v1/chat/completions')
        .send({
          model: 'alpha/small',
          stream: true,
          stream_options: { include_usage: false },
        });
      expect(res.text).toBe('data: {"model":"small","delta":"a"}\n\ndata: [DONE]\n\n');
      expect(alpha.seen.at(-1)?.body).toMatchObject({ stream_options: { include_usage: false } });
    });

    it('passes a provider’s own error through untouched', async () => {
      const res = await request(app).post('/w/team/v1/chat/completions').send({ model: 'alpha/broken' });
      expect(res.status).toBe(429);
      expect(res.body.error).toMatchObject({ message: 'slow down', type: 'rate_limit_error' });
    });

    it('answers 404 model_not_found for a model outside the scope', async () => {
      const cases = [
        { url: '/v1/chat/completions', model: 'nope/x' },
        { url: '/v1/chat/completions', model: 'unprefixed' },
        { url: '/w/team/v1/chat/completions', model: 'alpha/large' },
        { url: '/w/team/v1/chat/completions', model: 'beta/org/embed' },
      ];
      for (const { url, model } of cases) {
        const res = await request(app).post(url).send({ model });
        expect(res.status).toBe(404);
        expect(res.body.error).toMatchObject({ type: 'invalid_request_error', code: 'model_not_found' });
      }
    });

    it('answers 400 for a body without a model, and for malformed JSON', async () => {
      const missing = await request(app).post('/v1/chat/completions').send({ messages: [] });
      expect(missing.status).toBe(400);
      expect(missing.body.error.type).toBe('invalid_request_error');
      const malformed = await request(app)
        .post('/v1/chat/completions')
        .set('Content-Type', 'application/json')
        .send('{nope');
      expect(malformed.status).toBe(400);
      expect(malformed.body.error.type).toBe('invalid_request_error');
    });

    it('answers 502 when the provider cannot be reached', async () => {
      await addProvider({ name: 'dead', baseUrl: 'http://127.0.0.1:1/v1' });
      const res = await request(app).post('/v1/chat/completions').send({ model: 'dead/x' });
      expect(res.status).toBe(502);
      expect(res.body.error).toMatchObject({ type: 'api_error', code: 'upstream_failed' });
    });

    it('answers 504 when the provider does not start answering in time', async () => {
      const never: UpstreamFetch = (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      const res = await request(build(never, 30)).post('/v1/chat/completions').send({ model: 'alpha/small' });
      expect(res.status).toBe(504);
      expect(res.body.error.code).toBe('upstream_timeout');
    });

    it('answers 404 for a GET it does not serve', async () => {
      const res = await request(app).get('/v1/files');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    });
  });

  describe('usage', () => {
    const chat = (model: string, extra: Record<string, unknown> = {}, base = '/v1') =>
      request(app)
        .post(`${base}/chat/completions`)
        .send({ model, ...extra });
    const getUsage = async () => {
      await usage.settle();
      return readUsage(db);
    };
    const NOTHING = { providers: [], workspaces: [], pools: [] };
    const ANY_ID = expect.any(String);

    beforeEach(async () => {
      await addProvider({ name: 'alpha', baseUrl: alpha.baseUrl, apiKey: 'sk-alpha' });
      await addProvider({ name: 'beta', baseUrl: beta.baseUrl });
      await addWorkspace({ name: 'Team', members: { alpha: {} } });
    });

    it('is empty before any request', async () => {
      expect(await getUsage()).toEqual(NOTHING);
    });

    it('adds up requests and reported tokens per model, per provider and per day', async () => {
      await chat('alpha/large');
      await chat('alpha/large');
      await chat('alpha/small', { stream: true });
      await request(app).post('/v1/embeddings').send({ model: 'beta/org/embed', input: 'x' });
      const day = localDay(new Date());

      expect(await getUsage()).toEqual({
        providers: [
          {
            providerId: ANY_ID,
            provider: 'alpha',
            requests: 3,
            inputTokens: 27,
            outputTokens: 8,
            models: [
              { upstreamId: 'large', requests: 2, inputTokens: 22, outputTokens: 6 },
              { upstreamId: 'small', requests: 1, inputTokens: 5, outputTokens: 2 },
            ],
            days: [{ day, requests: 3, inputTokens: 27, outputTokens: 8 }],
          },
          {
            providerId: ANY_ID,
            provider: 'beta',
            requests: 1,
            inputTokens: 4,
            outputTokens: 0,
            models: [{ upstreamId: 'org/embed', requests: 1, inputTokens: 4, outputTokens: 0 }],
            days: [{ day, requests: 1, inputTokens: 4, outputTokens: 0 }],
          },
        ],
        workspaces: [],
        pools: [],
      });
    });

    it('counts a workspace’s requests under the workspace and under the provider', async () => {
      await chat('alpha/large', {}, '/w/team/v1');
      await chat('alpha/large');
      const day = localDay(new Date());

      const counts = await getUsage();
      expect(counts.providers).toMatchObject([{ provider: 'alpha', requests: 2, inputTokens: 22 }]);
      expect(counts.workspaces).toEqual([
        {
          workspaceId: ANY_ID,
          workspace: 'team',
          requests: 1,
          inputTokens: 11,
          outputTokens: 3,
          models: [
            {
              providerId: ANY_ID,
              provider: 'alpha',
              upstreamId: 'large',
              requests: 1,
              inputTokens: 11,
              outputTokens: 3,
            },
          ],
          days: [{ day, requests: 1, inputTokens: 11, outputTokens: 3 }],
        },
      ]);
    });

    it('keeps a renamed workspace’s counts, and a deleted one’s under the provider', async () => {
      await chat('alpha/large', {}, '/w/team/v1');
      await db.update(workspaces).set({ name: 'Research' }).where(eq(workspaces.slug, 'team'));
      expect((await getUsage()).workspaces).toMatchObject([{ workspace: 'team', requests: 1 }]);

      await db.delete(workspaces).where(eq(workspaces.slug, 'team'));
      const counts = await getUsage();
      expect(counts.workspaces).toEqual([]);
      expect(counts.providers).toMatchObject([{ provider: 'alpha', requests: 1 }]);
    });

    it('counts a request that names a pool under the pool, and under its target’s provider', async () => {
      await addPool({ name: 'shared', targets: [{ provider: 'alpha', model: 'large' }] });
      await chat('shared');
      await chat('alpha/large');

      const counts = await getUsage();
      expect(counts.providers).toMatchObject([{ provider: 'alpha', requests: 2 }]);
      expect(counts.pools).toMatchObject([
        { poolId: ANY_ID, pool: 'shared', requests: 1, models: [{ provider: 'alpha', upstreamId: 'large' }] },
      ]);
    });

    it('counts a request without tokens when the provider reports none', async () => {
      await chat('alpha/small', { stream: true, stream_options: { include_usage: false } });
      expect((await getUsage()).providers).toMatchObject([
        { provider: 'alpha', requests: 1, inputTokens: 0, outputTokens: 0 },
      ]);
    });

    it('does not count a provider’s error, or a request that never reached one', async () => {
      await chat('alpha/broken');
      await chat('ghost/model');
      expect(await getUsage()).toEqual(NOTHING);
    });

    it('drops a deleted provider’s counts', async () => {
      await chat('alpha/large', {}, '/w/team/v1');
      await db.delete(providers).where(eq(providers.name, 'alpha'));
      expect(await getUsage()).toEqual(NOTHING);
    });

    it('resets every count', async () => {
      await chat('alpha/large', {}, '/w/team/v1');
      const reset = await gql('mutation { resetUsage }');
      expect(reset.data.resetUsage).toBe(true);
      expect(await getUsage()).toEqual(NOTHING);
    });
  });
});
