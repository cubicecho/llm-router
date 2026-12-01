import { MS_PER_SECOND, type RouterStatus } from '@llm-router/shared';
import { Router } from 'express';
import { effectiveAuth } from '../../config/effective-auth.ts';
import { SERVER_VERSION } from '../../core/version.ts';
import { providers, workspaces } from '../../db/schema.ts';
import type { ApiDeps } from '../deps.ts';

/**
 * Builds the router-wide status endpoint.
 *
 * @param deps.db - Counted for the status.
 * @returns The router, with paths relative to /api; uptime counts from this call.
 */
export function createSystemRoutes({ db }: ApiDeps): Router {
  const startedAt = Date.now();
  const router = Router();

  router.get('/status', async (_req, res) => {
    const [providerCount, workspaceCount] = await Promise.all([db.$count(providers), db.$count(workspaces)]);
    const status: RouterStatus = {
      version: SERVER_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / MS_PER_SECOND),
      providerCount,
      workspaceCount,
      authEnabled: effectiveAuth().enabled,
    };
    res.json(status);
  });

  return router;
}
