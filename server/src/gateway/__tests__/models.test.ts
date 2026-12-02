import { ErrorCode } from '@llm-router/shared';
import { Response } from 'undici';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndpointScope } from '../endpoint-scope.ts';
import { listScopeModels, ModelCatalog } from '../models.ts';
import type { UpstreamFetch } from '../upstream-fetch.ts';
import { providerRow } from './rows.ts';

const ALPHA = providerRow('alpha');
const BETA = providerRow('beta');
const CACHE_SECONDS = 60;
const ERROR_BODY_MAX_CHARS = 10;
const NOT_FOUND = 404;

/** A provider that lists `ids`, and counts how often it was asked. */
function listing(ids: string[]): { fetch: UpstreamFetch; calls: () => number } {
  let calls = 0;
  return {
    fetch: async () => {
      calls += 1;
      return Response.json({ data: ids.map((id) => ({ id, owned_by: 'stub' })) });
    },
    calls: () => calls,
  };
}

describe('ModelCatalog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('lists a provider at <baseUrl>/models and keeps what it said about each model', async () => {
    const urls: string[] = [];
    const fetch: UpstreamFetch = async (url) => {
      urls.push(url);
      return Response.json({ data: [{ id: 'small', owned_by: 'stub' }] });
    };
    const models = await new ModelCatalog(fetch).list(ALPHA);
    expect(urls).toEqual(['http://alpha.test/v1/models']);
    expect(models).toEqual([{ id: 'small', owned_by: 'stub' }]);
  });

  it('reuses a listing until it is older than the cache time', async () => {
    const provider = listing(['small']);
    const catalog = new ModelCatalog(provider.fetch, { modelListCacheSeconds: CACHE_SECONDS });
    await catalog.list(ALPHA);
    vi.advanceTimersByTime((CACHE_SECONDS - 1) * 1000);
    await catalog.list(ALPHA);
    expect(provider.calls()).toBe(1);
    vi.advanceTimersByTime(2000);
    await catalog.list(ALPHA);
    expect(provider.calls()).toBe(2);
  });

  it('fetches again for a provider that was saved, and after forget', async () => {
    const provider = listing(['small']);
    const catalog = new ModelCatalog(provider.fetch);
    await catalog.list(ALPHA);
    await catalog.list({ ...ALPHA });
    expect(provider.calls()).toBe(1);
    const saved = { ...ALPHA, updatedAt: new Date('2026-06-01T00:00:00Z') };
    await catalog.list(saved);
    expect(provider.calls()).toBe(2);
    catalog.forget(ALPHA.id);
    await catalog.list(saved);
    expect(provider.calls()).toBe(3);
  });

  it('does not keep a failed listing', async () => {
    let calls = 0;
    const fetch: UpstreamFetch = async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('connect ECONNREFUSED');
      }
      return Response.json({ data: [] });
    };
    const catalog = new ModelCatalog(fetch);
    await expect(catalog.list(ALPHA)).rejects.toMatchObject({ code: ErrorCode.UpstreamFailed });
    await expect(catalog.list(ALPHA)).resolves.toEqual([]);
  });

  it('reports a non-2xx answer as a 502, with only the start of its body', async () => {
    const fetch: UpstreamFetch = async () => new Response('0123456789-and-the-rest', { status: NOT_FOUND });
    const catalog = new ModelCatalog(fetch, { errorBodyMaxChars: ERROR_BODY_MAX_CHARS });
    await expect(catalog.list(ALPHA)).rejects.toMatchObject({
      code: ErrorCode.UpstreamFailed,
      detail: `http://alpha.test/v1/models answered ${NOT_FOUND}: 0123456789`,
    });
  });

  it('reports a body that is not a model list as a 502', async () => {
    for (const body of ['<html>', '{"models":[]}']) {
      const catalog = new ModelCatalog(async () => new Response(body));
      await expect(catalog.list(ALPHA)).rejects.toMatchObject({ code: ErrorCode.UpstreamFailed });
    }
  });
});

describe('ModelCatalog with a llama.cpp provider', () => {
  const LOADED = { value: 'loaded' };
  const SERVED_WINDOW = 4096;

  it('puts the window each running model is served in on it as context_length', async () => {
    const urls: string[] = [];
    const fetch: UpstreamFetch = async (url) => {
      urls.push(url);
      if (url.endsWith('/models')) {
        return Response.json({
          data: [
            { id: 'running', owned_by: 'llamacpp', status: LOADED, meta: { n_ctx_train: 262_144 } },
            { id: 'asleep', owned_by: 'llamacpp', status: { value: 'unloaded' } },
            { id: 'stated', owned_by: 'llamacpp', status: LOADED, context_length: 100 },
          ],
        });
      }
      return Response.json({ default_generation_settings: { n_ctx: SERVED_WINDOW } });
    };
    const models = await new ModelCatalog(fetch).list(ALPHA);
    expect(models.map(({ id, context_length }) => ({ id, context_length }))).toEqual([
      { id: 'running', context_length: SERVED_WINDOW },
      { id: 'asleep', context_length: undefined },
      { id: 'stated', context_length: 100 },
    ]);
    expect(urls).toEqual(['http://alpha.test/v1/models', 'http://alpha.test/props?model=running']);
  });

  it('asks a single-model server, which has no status, by its trained window alone', async () => {
    const fetch: UpstreamFetch = async (url) =>
      url.endsWith('/models')
        ? Response.json({ data: [{ id: 'model.gguf', meta: { n_ctx_train: 32_768 } }] })
        : Response.json({ default_generation_settings: { n_ctx: SERVED_WINDOW } });
    const [model] = await new ModelCatalog(fetch).list(ALPHA);
    expect(model?.context_length).toBe(SERVED_WINDOW);
  });

  it('lists the models as they came when /props fails or says no window', async () => {
    const listed = { id: 'running', owned_by: 'llamacpp' };
    const answers: (() => Promise<Response>)[] = [
      async () => {
        throw new Error('connect ECONNREFUSED');
      },
      async () => new Response('nope', { status: NOT_FOUND }),
      async () => new Response('<html>'),
      async () => Response.json({ default_generation_settings: {} }),
    ];
    for (const answer of answers) {
      const fetch: UpstreamFetch = (url) =>
        url.endsWith('/models') ? Promise.resolve(Response.json({ data: [listed] })) : answer();
      await expect(new ModelCatalog(fetch).list(ALPHA)).resolves.toEqual([listed]);
    }
  });
});

describe('listScopeModels', () => {
  it('merges the members in order, under routed ids, and leaves out what an allowlist hides', async () => {
    const fetch: UpstreamFetch = async (url) =>
      Response.json({ data: url.includes('alpha') ? [{ id: 'small' }, { id: 'large' }] : [{ id: 'org/embed' }] });
    const scope: EndpointScope = {
      label: 'the test endpoint',
      members: [{ provider: ALPHA, allowedModels: ['small'] }, { provider: BETA }],
      pools: [],
    };
    const { models, skipped } = await listScopeModels(scope, new ModelCatalog(fetch));
    expect(models.map(({ id, provider, upstreamId }) => ({ id, provider, upstreamId }))).toEqual([
      { id: 'alpha/small', provider: 'alpha', upstreamId: 'small' },
      { id: 'beta/org/embed', provider: 'beta', upstreamId: 'org/embed' },
    ]);
    expect(skipped).toEqual([]);
  });

  it('skips a member that cannot be listed and still lists the rest', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch: UpstreamFetch = async (url) => {
      if (url.includes('alpha')) {
        throw new Error('connect ECONNREFUSED');
      }
      return Response.json({ data: [{ id: 'embed' }] });
    };
    const scope: EndpointScope = {
      label: 'the test endpoint',
      members: [{ provider: ALPHA }, { provider: BETA }],
      pools: [],
    };
    const { models, skipped } = await listScopeModels(scope, new ModelCatalog(fetch));
    expect(models.map((model) => model.id)).toEqual(['beta/embed']);
    expect(skipped).toMatchObject([{ provider: 'alpha' }]);
    vi.restoreAllMocks();
  });
});
