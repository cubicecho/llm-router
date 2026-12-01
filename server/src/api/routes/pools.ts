import {
  createPoolRequestSchema,
  HttpStatus,
  type PoolConfig,
  type PoolLoad,
  type PoolStatus,
  type PoolTarget,
  poolConfigSchema,
  updatePoolRequestSchema,
} from '@llm-router/shared';
import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { readPools, readProviders } from '../../config/reads.ts';
import { savePool } from '../../config/writes.ts';
import { badInput, conflict, notFound } from '../../core/errors.ts';
import { pools } from '../../db/schema.ts';
import type { ApiDeps } from '../deps.ts';
import { keptOrCleared } from './kept-or-cleared.ts';

/**
 * Builds pool CRUD and each pool's live load, mounted at /api/pools.
 *
 * @param deps.db - Holds the pools. Deleting one takes it off every workspace.
 * @param deps.balancer - Counts the requests in flight to each target.
 * @returns The router, with paths relative to /api/pools.
 */
export function createPoolRoutes({ db, balancer }: ApiDeps): Router {
  const router = Router();

  const findPool = async (name: string): Promise<PoolConfig | undefined> =>
    (await readPools(db)).find((pool) => pool.name === name);

  const requirePool = async (name: string): Promise<PoolConfig> => {
    const pool = await findPool(name);
    if (!pool) {
      throw notFound(`Unknown pool "${name}"`);
    }
    return pool;
  };

  /** Writes a pool and reads it back. */
  const save = async (config: PoolConfig): Promise<PoolStatus> => {
    await savePool(db, config);
    return requirePool(config.name);
  };

  /** Every target must name a provider that currently exists. */
  const assertTargetsExist = async (targets: readonly PoolTarget[] | undefined): Promise<void> => {
    const known = new Set((await readProviders(db)).map((provider) => provider.name));
    const unknown = targets?.find((target) => known.has(target.provider) === false);
    if (unknown) {
      throw badInput(`Unknown provider "${unknown.provider}" in pool targets`);
    }
  };

  router.get('/', async (_req, res) => {
    const body: PoolStatus[] = await readPools(db);
    res.json(body);
  });

  router.post('/', async (req, res) => {
    const request = createPoolRequestSchema.parse(req.body);
    if (await findPool(request.name)) {
      throw conflict(`Pool "${request.name}" already exists`);
    }
    await assertTargetsExist(request.targets);
    const saved = await save(
      poolConfigSchema.parse({
        ...request,
        displayName: request.displayName || undefined,
        description: request.description || undefined,
      }),
    );
    res.status(HttpStatus.Created).json(saved);
  });

  router.get('/:name', async (req, res) => {
    const body: PoolStatus = await requirePool(req.params.name);
    res.json(body);
  });

  router.patch('/:name', async (req, res) => {
    const existing = await requirePool(req.params.name);
    const update = updatePoolRequestSchema.parse(req.body);
    await assertTargetsExist(update.targets);
    const isLoadFactorLeftOut = update.maxLoadFactor === undefined;
    const saved = await save(
      poolConfigSchema.parse({
        ...existing,
        displayName: keptOrCleared(update.displayName, existing.displayName),
        description: keptOrCleared(update.description, existing.description),
        enabled: update.enabled ?? existing.enabled,
        strategy: update.strategy ?? existing.strategy,
        affinity: update.affinity ?? existing.affinity,
        // Null turns bounded load off.
        maxLoadFactor: isLoadFactorLeftOut ? existing.maxLoadFactor : (update.maxLoadFactor ?? undefined),
        targets: update.targets ?? existing.targets,
      }),
    );
    res.json(saved);
  });

  router.delete('/:name', async (req, res) => {
    const { name } = await requirePool(req.params.name);
    await db.delete(pools).where(eq(pools.name, name));
    res.status(HttpStatus.NoContent).end();
  });

  router.get('/:name/load', async (req, res) => {
    const { name } = await requirePool(req.params.name);
    const pool = await db.query.pools.findFirst({
      where: { name },
      with: { targets: { orderBy: { position: 'asc', id: 'asc' }, with: { provider: true } } },
    });
    const body: PoolLoad = {
      targets: (pool?.targets ?? []).map(({ provider, model }) => ({
        provider: provider.name,
        model,
        inFlight: balancer.inFlightTo(provider.id, model),
        available: provider.enabled,
      })),
    };
    res.json(body);
  });

  return router;
}
