import { HttpStatus, type UsageResponse } from '@llm-router/shared';
import { Router } from 'express';
import { usage } from '../../db/schema.ts';
import { readUsage } from '../../usage/summary.ts';
import type { ApiDeps } from '../deps.ts';

/**
 * Builds the usage routes, mounted at /api/usage: reading the counts, and resetting them.
 *
 * @param deps.db - Holds the usage rows.
 * @returns The router, with paths relative to /api/usage.
 */
export function createUsageRoutes({ db }: ApiDeps): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const body: UsageResponse = await readUsage(db);
    res.json(body);
  });

  router.delete('/', async (_req, res) => {
    await db.delete(usage);
    res.status(HttpStatus.NoContent).end();
  });

  return router;
}
