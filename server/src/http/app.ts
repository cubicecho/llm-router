import { existsSync } from 'node:fs';
import path from 'node:path';
import { checkHealth, createOriginMiddleware, createStaticHandler } from '@cubicecho/server-kit/http';
import { GLOBAL_ENDPOINT_PATH, HttpStatus, WORKSPACE_PATH_PREFIX, workspaceEndpointPath } from '@llm-router/shared';
import express from 'express';
import { allowedOrigins, responseTimeoutMs as envResponseTimeoutMs } from '../config/env.ts';
import { HTTP_DEFAULTS } from '../core/defaults.ts';
import { forbidden, notFound } from '../core/errors.ts';
import { SERVER_VERSION } from '../core/version.ts';
import type { DB } from '../db/client.ts';
import { disabledLanProviders, type LanProviders } from '../discovery/lan-providers.ts';
import { PoolBalancer } from '../gateway/balancer.ts';
import { globalScope, workspaceScope } from '../gateway/endpoint-scope.ts';
import { ModelCatalog } from '../gateway/models.ts';
import { openAiErrorMiddleware, sendOpenAiError } from '../gateway/openai-error.ts';
import { createPropsHandler } from '../gateway/props.ts';
import { StreamUsageRefusals } from '../gateway/proxy.ts';
import { createEndpointRouter } from '../gateway/routes.ts';
import { PROPS_PATH } from '../gateway/served-window.ts';
import type { UpstreamFetch } from '../gateway/upstream-fetch.ts';
import { createGraphQLHandler } from '../graphql/handler.ts';
import { UsageLog } from '../usage/log.ts';
import { errorMiddleware } from './error-middleware.ts';
import { outboundFetch } from './tuning.ts';

/**
 * Path prefixes the backend answers. The web UI's fallback leaves them alone, and a miss under one is a JSON 404:
 * a client probing an API path must not be handed `index.html` with a 200.
 */
const BACKEND_PATH_PREFIXES = [
  '/graphql',
  GLOBAL_ENDPOINT_PATH,
  WORKSPACE_PATH_PREFIX,
  PROPS_PATH,
  '/healthz',
] as const;

/**
 * Tells whether a request path is one the backend answers.
 *
 * @param requestPath - The request's path, without its query string.
 * @returns True for a prefix itself and anything under it (`/w/team/props`), false for a lookalike (`/workspaces`).
 */
function isBackendPath(requestPath: string): boolean {
  return BACKEND_PATH_PREFIXES.some((prefix) => requestPath === prefix || requestPath.startsWith(`${prefix}/`));
}

/** The route parameter that carries a workspace's slug. */
const SLUG_PARAM = 'slug';

/** What the Express app is built over. */
export interface AppDeps {
  db: DB;
  /** Override for tests; a keep-alive `fetch` is made when absent. */
  fetch?: UpstreamFetch;
  /** Override for tests; a catalog over `fetch` is made when absent. */
  catalog?: ModelCatalog;
  /** Writes the usage rows. One over `db` is made when absent; boot passes its own, to wait for it on shutdown. */
  usage?: UsageLog;
  /** Override for tests; a balancer with nothing in flight when absent. */
  balancer?: PoolBalancer;
  /** The providers found on the LAN. Boot passes its own; one that never watches when absent. */
  lanProviders?: LanProviders;
  /** Override for tests; `RESPONSE_TIMEOUT_MS` when absent. */
  responseTimeoutMs?: number;
  /** Override for tests; `<repo>/app/dist` when absent. */
  appDistDir?: string;
}

/**
 * Builds the Express app (separate from listen() so tests can drive it with supertest).
 *
 * @param deps - The database, plus the test overrides.
 * @returns The app: /healthz, /graphql, /v1, /w/<slug>/v1, /props and /w/<slug>/props, and the built web UI when its
 * directory exists.
 */
export function createApp(deps: AppDeps): express.Express {
  const { db } = deps;
  const fetch = deps.fetch ?? outboundFetch();
  const catalog = deps.catalog ?? new ModelCatalog(fetch);
  const usage = deps.usage ?? new UsageLog(db);
  const balancer = deps.balancer ?? new PoolBalancer();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: HTTP_DEFAULTS.bodyLimit }));

  const responseTimeoutMs = deps.responseTimeoutMs ?? envResponseTimeoutMs();
  // Read on every request. A DNS-rebound browser request carries a foreign Origin; there is no auth until #21.
  const getAllowedOrigins = () => allowedOrigins();
  // The /v1 doors refuse in OpenAI's envelope, so a client SDK reports the reason. /graphql keeps the kit's
  // `{ error, code }`.
  const openAiOriginGuard = createOriginMiddleware(getAllowedOrigins, (res, message) => {
    sendOpenAiError(res, forbidden(message));
  });

  // Unhealthy while Postgres does not answer, and never says why.
  app.get('/healthz', async (_req, res) => {
    const health = await checkHealth(db, SERVER_VERSION);
    res.status(health.ok ? HttpStatus.Ok : HttpStatus.ServiceUnavailable).json(health);
  });

  const graphql = createGraphQLHandler({
    db,
    catalog,
    balancer,
    startedAt: new Date(),
    lanProviders: deps.lanProviders ?? disabledLanProviders(),
  });
  // `all`, not `use`: a mounted `use` strips the path, and Yoga matches its endpoint itself.
  app.all(graphql.graphqlEndpoint, createOriginMiddleware(getAllowedOrigins), (req, res) => graphql(req, res));

  const streamUsageRefusals = new StreamUsageRefusals();
  const gateway = { catalog, fetch, usage, balancer, streamUsageRefusals, responseTimeoutMs };
  const resolveGlobal = () => globalScope(db);
  const resolveWorkspace = async (req: express.Request) => {
    const slug = String(req.params[SLUG_PARAM]);
    const scope = await workspaceScope(db, { slug, enabled: true });
    if (scope === undefined) {
      throw notFound(`Unknown workspace "${slug}"`);
    }
    return scope;
  };
  app.use(GLOBAL_ENDPOINT_PATH, openAiOriginGuard, createEndpointRouter(gateway, resolveGlobal));
  app.use(workspaceEndpointPath(`:${SLUG_PARAM}`), openAiOriginGuard, createEndpointRouter(gateway, resolveWorkspace));
  // llama.cpp's /props sits at the server root beside /v1, so a client looks for it beside each endpoint's /v1.
  app.get(PROPS_PATH, openAiOriginGuard, createPropsHandler(gateway, resolveGlobal));
  app.get(
    `${WORKSPACE_PATH_PREFIX}/:${SLUG_PARAM}${PROPS_PATH}`,
    openAiOriginGuard,
    createPropsHandler(gateway, resolveWorkspace),
  );

  // Production: serve the built web UI with an SPA fallback for non-API GETs.
  const appDist = deps.appDistDir ?? path.resolve(import.meta.dirname, '../../../app/dist');
  if (existsSync(appDist)) {
    const serveApp = createStaticHandler(appDist);
    app.use((req, res, next) => {
      if (isBackendPath(req.path)) {
        next();
        return;
      }
      serveApp(req, res);
    });
  }

  app.use((req, _res, next) => {
    if (isBackendPath(req.path)) {
      throw notFound(`${req.method} ${req.path} is not served`);
    }
    next();
  });

  app.use(GLOBAL_ENDPOINT_PATH, openAiErrorMiddleware);
  app.use(WORKSPACE_PATH_PREFIX, openAiErrorMiddleware);
  app.use(PROPS_PATH, openAiErrorMiddleware);
  app.use(errorMiddleware);
  return app;
}
