import { poolConfigSchema, providerConfigSchema, workspaceConfigSchema } from '@llm-router/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { savePool, saveProvider, saveWorkspace } from '../../config/writes.ts';
import { closeTestDb, createTestDb, resetTestDb, type TestDb } from '../../db/__tests__/test-db.ts';
import { exposesModel, globalScope, type ScopePool, workspaceScope } from '../endpoint-scope.ts';
import { providerRow } from './rows.ts';

/** What a test compares of a pool: its name, and each target a request can go to. */
const targetsOf = ({ pool, candidates }: ScopePool) => [
  pool.name,
  candidates.map(({ provider, model }) => `${provider.name}/${model}`),
];

describe('endpoint scopes', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(() => closeTestDb(db));

  beforeEach(async () => {
    await resetTestDb(db);
    for (const name of ['beta', 'alpha', 'off']) {
      const provider = { name, baseUrl: `http://${name}.test/v1`, enabled: name !== 'off' };
      await saveProvider(db, providerConfigSchema.parse(provider));
    }
    const targets = ['beta', 'off', 'alpha'].map((provider) => ({ provider, model: 'small' }));
    await savePool(db, poolConfigSchema.parse({ name: 'mixed', targets }));
    await savePool(db, poolConfigSchema.parse({ name: 'resting', enabled: false, targets }));
    const members = { alpha: { models: ['small'] }, beta: { enabled: false }, off: {} };
    const pools = ['mixed', 'resting'];
    await saveWorkspace(db, workspaceConfigSchema.parse({ name: 'Team', slug: 'team', members, pools }));
  });

  it('gives the global endpoint every enabled provider, with no model filter', async () => {
    const scope = await globalScope(db);
    expect(scope.members.map(({ provider, allowedModels }) => [provider.name, allowedModels])).toEqual([
      ['alpha', undefined],
      ['beta', undefined],
    ]);
    expect(scope.workspaceId).toBeUndefined();
  });

  it('gives the global endpoint every enabled pool, its targets in order without a disabled provider’s', async () => {
    const { pools } = await globalScope(db);
    expect(pools.map(targetsOf)).toEqual([['mixed', ['beta/small', 'alpha/small']]]);
  });

  it('gives a workspace its enabled members that are an enabled provider, each with its allowlist', async () => {
    const scope = await workspaceScope(db, { slug: 'team', enabled: true });
    const members = scope?.members.map(({ provider, allowedModels }) => [provider.name, allowedModels]);
    expect(members).toEqual([['alpha', ['small']]]);
    expect(scope?.workspaceId).toEqual(expect.any(String));
  });

  it('gives a workspace the enabled pools it lists, whether or not their providers are members', async () => {
    const scope = await workspaceScope(db, { slug: 'team' });
    expect(scope?.pools.map(targetsOf)).toEqual([['mixed', ['beta/small', 'alpha/small']]]);
  });

  it('finds no workspace by an unknown slug, or a disabled one when asked for an enabled one', async () => {
    await saveWorkspace(db, workspaceConfigSchema.parse({ name: 'Off', slug: 'resting', enabled: false }));
    expect(await workspaceScope(db, { slug: 'nope' })).toBeUndefined();
    expect(await workspaceScope(db, { slug: 'resting', enabled: true })).toBeUndefined();
    expect(await workspaceScope(db, { slug: 'resting' })).toBeDefined();
  });
});

describe('exposesModel', () => {
  it('exposes every model when the member has no allowlist', () => {
    expect(exposesModel({ provider: providerRow('alpha') }, 'anything')).toBe(true);
  });

  it('exposes only the models on the allowlist', () => {
    const member = { provider: providerRow('alpha'), allowedModels: ['small'] };
    expect(exposesModel(member, 'small')).toBe(true);
    expect(exposesModel(member, 'large')).toBe(false);
  });
});
