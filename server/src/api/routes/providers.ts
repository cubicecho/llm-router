import {
  createProviderRequestSchema,
  HttpStatus,
  type ModelsResponse,
  type ProviderConfig,
  type ProviderStatus,
  providerConfigSchema,
  updateProviderRequestSchema,
} from '@llm-router/shared';
import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { providerFromRow, readProviders } from '../../config/reads.ts';
import { saveProvider } from '../../config/writes.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type ProviderRow, providers } from '../../db/schema.ts';
import { namespaceModel } from '../../gateway/naming.ts';
import type { ApiDeps } from '../deps.ts';
import { keptOrCleared } from './kept-or-cleared.ts';

/** The query value that asks for a fresh model listing instead of a cached one. */
const REFRESH_QUERY_VALUE = 'true';

/**
 * Renders a provider for the API, leaving its key out.
 *
 * @param provider - The stored config.
 * @returns The config without `apiKey`, plus whether one is stored.
 */
export function toProviderStatus(provider: ProviderConfig): ProviderStatus {
  const { apiKey, ...rest } = provider;
  return { ...rest, apiKeySet: Boolean(apiKey) };
}

/**
 * Builds provider CRUD and each provider's live model listing, mounted at /api/providers.
 *
 * @param deps.db - Holds the providers. Deleting one takes its place in workspaces and pools, and its usage, with it.
 * @param deps.catalog - Lists a provider's models.
 * @returns The router, with paths relative to /api/providers.
 */
export function createProviderRoutes({ db, catalog }: ApiDeps): Router {
  const router = Router();

  const findProvider = (name: string) => db.query.providers.findFirst({ where: { name } });

  const requireProvider = async (name: string): Promise<ProviderRow> => {
    const provider = await findProvider(name);
    if (!provider) {
      throw notFound(`Unknown provider "${name}"`);
    }
    return provider;
  };

  /** Writes a provider and reads it back as the API answers it. */
  const save = async (config: ProviderConfig): Promise<ProviderStatus> => {
    await saveProvider(db, config);
    return toProviderStatus(providerFromRow(await requireProvider(config.name)));
  };

  router.get('/', async (_req, res) => {
    res.json((await readProviders(db)).map(toProviderStatus));
  });

  router.post('/', async (req, res) => {
    const request = createProviderRequestSchema.parse(req.body);
    if (await findProvider(request.name)) {
      throw conflict(`Provider "${request.name}" already exists`);
    }
    const saved = await save(
      providerConfigSchema.parse({
        ...request,
        displayName: request.displayName || undefined,
        description: request.description || undefined,
        apiKey: request.apiKey || undefined,
      }),
    );
    res.status(HttpStatus.Created).json(saved);
  });

  router.get('/:name', async (req, res) => {
    res.json(toProviderStatus(providerFromRow(await requireProvider(req.params.name))));
  });

  router.patch('/:name', async (req, res) => {
    const existing = providerFromRow(await requireProvider(req.params.name));
    const update = updateProviderRequestSchema.parse(req.body);
    const saved = await save(
      providerConfigSchema.parse({
        ...existing,
        displayName: keptOrCleared(update.displayName, existing.displayName),
        description: keptOrCleared(update.description, existing.description),
        enabled: update.enabled ?? existing.enabled,
        baseUrl: update.baseUrl ?? existing.baseUrl,
        // The key is write-only, so this is the one way to remove it.
        apiKey: keptOrCleared(update.apiKey, existing.apiKey),
        headers: update.headers ?? existing.headers,
      }),
    );
    res.json(saved);
  });

  router.delete('/:name', async (req, res) => {
    const { id } = await requireProvider(req.params.name);
    await db.delete(providers).where(eq(providers.id, id));
    catalog.forget(id);
    res.status(HttpStatus.NoContent).end();
  });

  router.get('/:name/models', async (req, res) => {
    const provider = await requireProvider(req.params.name);
    if (req.query.refresh === REFRESH_QUERY_VALUE) {
      catalog.forget(provider.id);
    }
    const upstreamModels = await catalog.list(provider);
    const body: ModelsResponse = {
      models: upstreamModels.map((model) => ({
        id: namespaceModel(provider.name, model.id),
        provider: provider.name,
        upstreamId: model.id,
      })),
      skipped: [],
    };
    res.json(body);
  });

  return router;
}
