import {
  createWorkspaceRequestSchema,
  HttpStatus,
  type ModelsResponse,
  slugify,
  updateWorkspaceRequestSchema,
  type WorkspaceConfig,
  type WorkspaceStatus,
  workspaceConfigSchema,
  workspaceEndpointPath,
  workspaceSlugSchema,
} from '@llm-router/shared';
import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { readPools, readProviders, readWorkspaces } from '../../config/reads.ts';
import { saveWorkspace } from '../../config/writes.ts';
import { badInput, conflict, notFound } from '../../core/errors.ts';
import { workspaces } from '../../db/schema.ts';
import { workspaceScope } from '../../gateway/endpoint-scope.ts';
import { listScopeModels } from '../../gateway/models.ts';
import type { ApiDeps } from '../deps.ts';
import { keptOrCleared } from './kept-or-cleared.ts';

/**
 * Builds workspace CRUD and each workspace's merged model listing, mounted at /api/workspaces.
 *
 * @param deps.db - Holds the workspaces. A rename keeps the slug, and so the URL.
 * @param deps.catalog - Lists each member's models.
 * @returns The router, with paths relative to /api/workspaces.
 */
export function createWorkspaceRoutes({ db, catalog }: ApiDeps): Router {
  const router = Router();

  const toWorkspaceStatus = (workspace: WorkspaceConfig): WorkspaceStatus => ({
    ...workspace,
    path: workspaceEndpointPath(workspace.slug),
  });

  const findWorkspace = async (slug: string): Promise<WorkspaceConfig | undefined> =>
    (await readWorkspaces(db)).find((workspace) => workspace.slug === slug);

  const requireWorkspace = async (slug: string): Promise<WorkspaceConfig> => {
    const workspace = await findWorkspace(slug);
    if (!workspace) {
      throw notFound(`Unknown workspace "${slug}"`);
    }
    return workspace;
  };

  /** Writes a workspace and reads it back as the API answers it. */
  const save = async (config: WorkspaceConfig): Promise<WorkspaceStatus> => {
    await saveWorkspace(db, config);
    return toWorkspaceStatus(await requireWorkspace(config.slug));
  };

  /** Every member and pool must name one that currently exists. */
  const assertLinksExist = async (
    members: Record<string, unknown> = {},
    pools: readonly string[] = [],
  ): Promise<void> => {
    const knownProviders = new Set((await readProviders(db)).map((provider) => provider.name));
    const unknownMember = Object.keys(members).find((name) => knownProviders.has(name) === false);
    if (unknownMember !== undefined) {
      throw badInput(`Unknown provider "${unknownMember}" in workspace members`);
    }
    const knownPools = new Set((await readPools(db)).map((pool) => pool.name));
    const unknownPool = pools.find((name) => knownPools.has(name) === false);
    if (unknownPool !== undefined) {
      throw badInput(`Unknown pool "${unknownPool}" in workspace pools`);
    }
  };

  const requireValidSlug = (slug: string): string => {
    const parsed = workspaceSlugSchema.safeParse(slug);
    if (parsed.success === false) {
      throw badInput(`Invalid workspace slug "${slug}"`, 'derive a name that yields a valid URL slug');
    }
    return parsed.data;
  };

  router.get('/', async (_req, res) => {
    res.json((await readWorkspaces(db)).map(toWorkspaceStatus));
  });

  router.post('/', async (req, res) => {
    const request = createWorkspaceRequestSchema.parse(req.body);
    const slug = requireValidSlug(request.slug ?? slugify(request.name));
    if (await findWorkspace(slug)) {
      throw conflict(`Workspace "${slug}" already exists`);
    }
    await assertLinksExist(request.members, request.pools);
    const config = workspaceConfigSchema.parse({
      name: request.name,
      slug,
      enabled: request.enabled ?? true,
      description: request.description || undefined,
      members: request.members ?? {},
      pools: request.pools ?? [],
    });
    res.status(HttpStatus.Created).json(await save(config));
  });

  router.get('/:slug', async (req, res) => {
    res.json(toWorkspaceStatus(await requireWorkspace(req.params.slug)));
  });

  router.patch('/:slug', async (req, res) => {
    const existing = await requireWorkspace(req.params.slug);
    const update = updateWorkspaceRequestSchema.parse(req.body);
    await assertLinksExist(update.members, update.pools);
    const next = workspaceConfigSchema.parse({
      ...existing,
      name: update.name ?? existing.name,
      enabled: update.enabled ?? existing.enabled,
      description: keptOrCleared(update.description, existing.description),
      members: update.members ?? existing.members,
      pools: update.pools ?? existing.pools,
    });
    res.json(await save(next));
  });

  router.delete('/:slug', async (req, res) => {
    const { slug } = await requireWorkspace(req.params.slug);
    await db.delete(workspaces).where(eq(workspaces.slug, slug));
    res.status(HttpStatus.NoContent).end();
  });

  router.get('/:slug/models', async (req, res) => {
    const { slug } = req.params;
    const scope = await workspaceScope(db, { slug });
    if (scope === undefined) {
      throw notFound(`Unknown workspace "${slug}"`);
    }
    const { models, skipped } = await listScopeModels(scope, catalog);
    const body: ModelsResponse = {
      models: models.map(({ id, provider, upstreamId }) => ({ id, provider, upstreamId })),
      skipped,
    };
    res.json(body);
  });

  return router;
}
