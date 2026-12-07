import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PoolAffinity } from '@llm-router/shared';
import type { Request, Response } from 'express';
import { Headers as FetchHeaders, Response as FetchResponse } from 'undici';
import { USAGE_DEFAULTS } from '../core/defaults.ts';
import { badInput, errorMessage, HttpError, unavailable, upstreamFailed } from '../core/errors.ts';
import { isRecord } from '../core/is-record.ts';
import type { ProviderRow } from '../db/schema.ts';
import type { ServedBy, UsageLog } from '../usage/log.ts';
import { UsageReader } from '../usage/reader.ts';
import { affinityKey, SESSION_HEADER } from './affinity.ts';
import type { PoolBalancer, TargetOutcome } from './balancer.ts';
import { type EndpointScope, exposesModel, type ScopePool } from './endpoint-scope.ts';
import { splitNamespacedModel } from './naming.ts';
import { ModelNotFoundError } from './openai-error.ts';
import { JSON_CONTENT_TYPE, providerHeaders } from './provider-headers.ts';
import { fetchWithin, type UpstreamFetch, type UpstreamResponse, upstreamUrl } from './upstream-fetch.ts';

/**
 * Response headers that describe the provider's connection or encoding, not the body the router sends on.
 * `fetch` has already decoded the body, so its length and encoding no longer hold.
 */
const UNFORWARDED_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'content-encoding',
  'proxy-authenticate',
  'trailer',
  'upgrade',
]);

/** Path segments that would walk a provider URL out of its base path. */
const DOT_SEGMENTS = new Set(['.', '..']);

/** Paths under `/v1` whose streams report token counts only when `stream_options.include_usage` asks for them. */
const STREAM_USAGE_PATHS = new Set(['chat/completions', 'completions']);

/** The content type of a server-sent event stream. */
const EVENT_STREAM_TYPE = 'text/event-stream';

/** What a provider's refusal names when it is `stream_options.include_usage` it will not take. */
const REFUSES_STREAM_USAGE = /stream_options|include_usage/i;

/** The lowest status of a provider's own failure. */
const SERVER_ERROR_STATUS = 500;

/** The status of a provider that is turning requests away for now. */
const TOO_MANY_REQUESTS = 429;

/** The lowest and highest status of a refusal of the request itself. */
const CLIENT_ERROR_STATUSES = { lowest: 400, highest: 499 } as const;

/**
 * The providers that refused `stream_options.include_usage`, so the router stops adding it for them.
 *
 * @remarks
 * Kept in memory, per provider and base URL: one moved to another URL may be another server, and is asked
 * again. A restart forgets them, and each costs one refused request to learn again.
 */
export class StreamUsageRefusals {
  /** Provider id → the base URL it refused at. */
  private readonly refusedAt = new Map<string, string>();

  /**
   * Tells whether a provider has refused the field.
   *
   * @param provider - The provider.
   * @returns True when it refused at the base URL it has now.
   */
  has(provider: ProviderRow): boolean {
    return this.refusedAt.get(provider.id) === provider.baseUrl;
  }

  /**
   * Remembers that a provider refused the field.
   *
   * @param provider - The provider.
   */
  add(provider: ProviderRow): void {
    this.refusedAt.set(provider.id, provider.baseUrl);
  }
}

/** What one proxied call needs. */
export interface ProxyCall {
  /** The providers the endpoint serves. */
  scope: EndpointScope;
  /** The path under `/v1`, one segment per entry, e.g. `['chat', 'completions']`. */
  pathSegments: readonly string[];
  /** Reaches the provider. */
  fetch: UpstreamFetch;
  /** How long the provider may take to send response headers, in ms. */
  responseTimeoutMs: number;
  /** Counts the request and the tokens the provider reports for it. */
  usage: Pick<UsageLog, 'record'>;
  /** Picks the target of a request that names a pool. */
  balancer: PoolBalancer;
  /** The providers `stream_options.include_usage` is no longer added for. */
  streamUsageRefusals: StreamUsageRefusals;
}

/** How a request that names a pool is placed. */
export interface PoolRouting {
  balancer: PoolBalancer;
  /** The request's `X-Session-Id` header, when it has one. */
  sessionHeader: string | undefined;
}

/** A request body matched to the provider that serves its model. */
export interface RoutedBody {
  provider: ProviderRow;
  /** The body to send on, its `model` set to the provider's own id. */
  body: Record<string, unknown>;
  /** Frees the pool target's in-flight slot once the answer ends; does nothing for a provider's model id. */
  release: () => void;
  /** The pool the body named; left out for a provider's model id. */
  poolId?: string;
}

/** The release of a request that holds no pool slot. */
const NOTHING_TO_RELEASE = (): void => {};

/**
 * Tells whether a request body names a model.
 *
 * @param body - The parsed request body.
 * @returns True for a JSON object whose `model` is a string that is not empty.
 */
function namesModel(body: unknown): body is Record<string, unknown> & { model: string } {
  return isRecord(body) && typeof body.model === 'string' && body.model !== '';
}

/**
 * Sends a request that names a pool to one of its targets.
 *
 * @param scopePool - The pool and its candidates.
 * @param body - The request body.
 * @param routing - The balancer and the session header.
 * @returns The target's provider, the body with `model` set to the target's model, and the lease's release.
 * @throws A 503 HttpError when none of the pool's targets has an enabled provider.
 */
function routeToPool(scopePool: ScopePool, body: Record<string, unknown>, routing: PoolRouting): RoutedBody {
  const { pool, candidates } = scopePool;
  const hasNoTarget = candidates.length === 0;
  if (hasNoTarget) {
    throw unavailable(`Pool "${pool.name}" has no target whose provider is enabled`);
  }
  const isSticky = pool.affinity === PoolAffinity.Sticky;
  const key = isSticky ? affinityKey(body, routing.sessionHeader) : undefined;
  const lease = routing.balancer.acquire(pool, candidates, key);
  return { provider: lease.provider, body: { ...body, model: lease.model }, release: lease.release, poolId: pool.id };
}

/**
 * Finds the provider a request body's `model` names: directly as `<provider>/<model>`, or through a pool.
 *
 * @param scope - The endpoint's members and pools.
 * @param body - The parsed request body.
 * @param routing - Places a request that names a pool.
 * @returns The provider, the body with `model` rewritten to the provider's id, and what frees a pool slot.
 * @throws A 400 HttpError when the body has no `model`; a ModelNotFoundError when the endpoint does not serve it; a
 * 503 HttpError for a pool with no enabled target.
 */
export function routeBody(scope: EndpointScope, body: unknown, routing: PoolRouting): RoutedBody {
  if (namesModel(body) === false) {
    throw badInput('The request body must be a JSON object with a "model" string, as <provider>/<model> or a pool');
  }
  const scopePool = scope.pools.find((candidate) => candidate.pool.name === body.model);
  if (scopePool) {
    return routeToPool(scopePool, body, routing);
  }
  const served = findServedModel(scope, body.model);
  if (served === undefined) {
    throw new ModelNotFoundError(body.model);
  }
  return { provider: served.provider, body: { ...body, model: served.upstreamId }, release: NOTHING_TO_RELEASE };
}

/** A `<provider>/<model>` id matched to the member that serves it. */
export interface ServedModel {
  provider: ProviderRow;
  /** The model's id at the provider. */
  upstreamId: string;
}

/**
 * Finds the member of a scope that serves a `<provider>/<model>` id. Pools are not looked at.
 *
 * @param scope - The endpoint's members.
 * @param model - The id a client asked for.
 * @returns The provider and its own id for the model, or undefined when the endpoint does not serve it.
 */
export function findServedModel(scope: EndpointScope, model: string): ServedModel | undefined {
  const split = splitNamespacedModel(
    model,
    scope.members.map((member) => member.provider.name),
  );
  const member = scope.members.find((candidate) => candidate.provider.name === split?.providerName);
  if (split === undefined || member === undefined || exposesModel(member, split.upstreamId) === false) {
    return undefined;
  }
  return { provider: member.provider, upstreamId: split.upstreamId };
}

/**
 * Asks for token counts at the end of a streamed completion, which providers leave out unless asked.
 *
 * @param path - The path under `/v1`, e.g. `chat/completions`.
 * @param body - The body about to be sent to the provider.
 * @returns The body with `stream_options.include_usage` on, or the same body when it is not a streamed completion or
 * the client already chose.
 */
export function withStreamUsage(path: string, body: Record<string, unknown>): Record<string, unknown> {
  const isStreamedCompletion = STREAM_USAGE_PATHS.has(path) && body.stream === true;
  if (isStreamedCompletion === false) {
    return body;
  }
  const options = isRecord(body.stream_options) ? body.stream_options : {};
  const hasClientChosen = options.include_usage !== undefined;
  if (hasClientChosen) {
    return body;
  }
  return { ...body, stream_options: { ...options, include_usage: true } };
}

/**
 * Reads a response header.
 *
 * @param upstream - The provider's response.
 * @param wanted - The header's name, in lower case.
 * @returns The header's value, or an empty string when the response has none.
 */
export function responseHeader(upstream: UpstreamResponse, wanted: string): string {
  const byName = new Map<string, string>();
  upstream.headers.forEach((value, name) => {
    byName.set(name.toLowerCase(), value);
  });
  return byName.get(wanted) ?? '';
}

/**
 * Copies a provider's status and headers onto the client response, and sends them.
 *
 * @param upstream - The provider's response.
 * @param res - The client response; written in place.
 */
function forwardHead(upstream: UpstreamResponse, res: Response): void {
  res.status(upstream.status);
  upstream.headers.forEach((value, name) => {
    if (UNFORWARDED_RESPONSE_HEADERS.has(name.toLowerCase()) === false) {
      res.setHeader(name, value);
    }
  });
  // Sent now, so a stream's first event is not held back until the body has more to say.
  res.flushHeaders();
}

/** Where one request goes, and what it is counted under. */
interface UpstreamTarget {
  /** The provider that serves the request's model. */
  provider: ProviderRow;
  /** The provider's URL for the request, query string included. */
  url: string;
  /** The body to send, its `model` the provider's own id. */
  body: Record<string, unknown>;
  /** The body without the `stream_options.include_usage` the router added; the same object when it added nothing. */
  bareBody: Record<string, unknown>;
  /** What the request is counted under. */
  served: ServedBy;
  /** Frees the pool target's in-flight slot. */
  release: () => void;
}

/**
 * Settles which provider a request goes to, at which URL and with which body.
 *
 * @param call - The scope and the path under `/v1`.
 * @param req - The client request, body already parsed.
 * @returns The provider, its URL, the body to send, what to count the request under and what frees its pool slot.
 * @throws A 400 HttpError for a path that would leave the provider's base path or a body without a `model`; a
 * ModelNotFoundError when the endpoint does not serve the model.
 */
function upstreamTarget(call: ProxyCall, req: Request): UpstreamTarget {
  const { scope, pathSegments } = call;
  if (pathSegments.some((segment) => DOT_SEGMENTS.has(segment))) {
    throw badInput(`"${req.path}" is not a path this endpoint forwards`);
  }
  const routed = routeBody(scope, req.body, { balancer: call.balancer, sessionHeader: req.get(SESSION_HEADER) });
  const { provider } = routed;
  const path = pathSegments.map(encodeURIComponent).join('/');
  const { search } = new URL(req.originalUrl, 'http://router.invalid');
  const hasRefusedUsage = call.streamUsageRefusals.has(provider);
  return {
    provider,
    url: `${upstreamUrl(provider.baseUrl, path)}${search}`,
    body: hasRefusedUsage ? routed.body : withStreamUsage(pathSegments.join('/'), routed.body),
    bareBody: routed.body,
    served: {
      workspaceId: scope.workspaceId,
      poolId: routed.poolId,
      providerId: provider.id,
      upstreamId: String(routed.body.model),
    },
    release: routed.release,
  };
}

/**
 * Sends a request to its provider.
 *
 * @param call - How to reach the provider, and how long it may take.
 * @param target - The provider, its URL and the body.
 * @param req - The client request, for its `Accept` header.
 * @param signal - Aborts the provider request when the client goes away.
 * @returns The provider's response, headers received.
 * @throws A 502 HttpError when the provider cannot be reached, a 504 when it does not answer in time.
 */
async function askProvider(
  call: ProxyCall,
  target: UpstreamTarget,
  req: Request,
  signal: AbortSignal,
): Promise<UpstreamResponse> {
  const { provider } = target;
  try {
    return await fetchWithin(call.fetch, target.url, {
      method: 'POST',
      headers: providerHeaders(provider, {
        accept: req.get('accept') ?? JSON_CONTENT_TYPE,
        'content-type': JSON_CONTENT_TYPE,
      }),
      body: JSON.stringify(target.body),
      signal,
      timeoutMs: call.responseTimeoutMs,
    });
  } catch (cause) {
    if (cause instanceof HttpError) {
      throw cause;
    }
    throw upstreamFailed(`Provider "${provider.name}" could not be reached`, errorMessage(cause), { cause });
  }
}

/**
 * Rebuilds a response whose body has been read, so it can be forwarded as if it had not.
 *
 * @param upstream - The provider's response.
 * @param text - Its body, already read.
 * @returns A response with the same status, headers and body.
 */
function readResponse(upstream: UpstreamResponse, text: string): UpstreamResponse {
  const headers = new FetchHeaders();
  upstream.headers.forEach((value, name) => {
    headers.append(name, value);
  });
  return new FetchResponse(text, { status: upstream.status, headers });
}

/**
 * Sends a request to its provider, and sends it again without the router's `stream_options.include_usage` when the
 * provider refuses it.
 *
 * @param call - How to reach the provider, and the providers that refused the field before.
 * @param target - The provider, its URL and the body.
 * @param req - The client request.
 * @param signal - Aborts the provider request when the client goes away.
 * @returns The provider's response, headers received: the second one when the first refused the field.
 * @throws A 502 HttpError when the provider cannot be reached, a 504 when it does not answer in time.
 *
 * @remarks
 * Only a field the router added is taken back out; a client's own choice reaches the provider as it was sent. A
 * refusal is a 4xx whose body names `stream_options` or `include_usage`, and it is learned once per provider, so its
 * later streams go without the field and report no token counts. Any other 4xx is passed on as it came.
 */
async function askWithStreamUsage(
  call: ProxyCall,
  target: UpstreamTarget,
  req: Request,
  signal: AbortSignal,
): Promise<UpstreamResponse> {
  const upstream = await askProvider(call, target, req, signal);
  const hasAddedUsage = target.body !== target.bareBody;
  const isClientError =
    upstream.status >= CLIENT_ERROR_STATUSES.lowest && upstream.status <= CLIENT_ERROR_STATUSES.highest;
  if (hasAddedUsage === false || isClientError === false) {
    return upstream;
  }
  const text = await upstream.text();
  const isUsageRefusal = REFUSES_STREAM_USAGE.test(text);
  if (isUsageRefusal === false) {
    return readResponse(upstream, text);
  }
  const { provider } = target;
  call.streamUsageRefusals.add(provider);
  console.warn(
    `[gateway] provider "${provider.name}" refused stream_options.include_usage (${upstream.status}); ` +
      'its streams are sent on without it from now on, and report no token counts',
  );
  return askProvider(call, { ...target, body: target.bareBody }, req, signal);
}

/**
 * Tells what a provider's status says about the provider, rather than about the request.
 *
 * @param status - The provider's status.
 * @returns A failure for a 5xx or a 429; answered for anything else, a refused request included.
 */
export function answerOutcome(status: number): TargetOutcome {
  const isFailure = status >= SERVER_ERROR_STATUS || status === TOO_MANY_REQUESTS;
  return isFailure ? { ok: false, error: `The provider answered ${status}` } : { ok: true };
}

/**
 * Makes a pass-through stream that shows each chunk to a usage reader.
 *
 * @param reader - Reads the token counts out of the body as it goes by.
 * @returns The stream; the bytes it sends on are the ones it was given.
 */
function usageTap(reader: UsageReader): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      reader.push(chunk);
      done(null, chunk);
    },
  });
}

/**
 * Sends a request to its target and pipes the answer back, counting what it reports.
 *
 * @param call - How to reach the provider, and where to count.
 * @param target - The provider, its URL and the body.
 * @param req - The client request.
 * @param res - The client response.
 * @throws An HttpError before anything is sent: 502 or 504 for the provider.
 */
async function forwardToTarget(call: ProxyCall, target: UpstreamTarget, req: Request, res: Response): Promise<void> {
  const { usage } = call;
  const { provider, served } = target;

  const clientGone = new AbortController();
  res.on('close', () => {
    if (res.writableFinished === false) {
      clientGone.abort();
    }
  });

  // The client may have left while the scope was read, before there was anything to listen with.
  if (res.destroyed) {
    clientGone.abort();
  }

  const recordOutcome = (outcome: TargetOutcome): void =>
    call.balancer.recordOutcome(provider.id, served.upstreamId, outcome);
  let upstream: UpstreamResponse;
  try {
    upstream = await askWithStreamUsage(call, target, req, clientGone.signal);
  } catch (error) {
    // A client that left says nothing about the provider.
    if (clientGone.signal.aborted === false) {
      recordOutcome({ ok: false, error: errorMessage(error) });
    }
    throw error;
  }
  recordOutcome(answerOutcome(upstream.status));

  forwardHead(upstream, res);
  if (upstream.body === null) {
    if (upstream.ok) {
      usage.record(served);
    }
    res.end();
    return;
  }
  // The body is read for its token counts as it goes by; the bytes sent on are the provider's own.
  const reader = new UsageReader(
    responseHeader(upstream, 'content-type').includes(EVENT_STREAM_TYPE),
    USAGE_DEFAULTS.maxResponseBytes,
  );
  const source = Readable.fromWeb(upstream.body);
  // Asked as the stream fails: the pipeline then closes the response, and by the catch below a provider that broke
  // and a client that left look the same.
  let didProviderBreak = false;
  source.once('error', () => {
    didProviderBreak = clientGone.signal.aborted === false;
  });
  try {
    await pipeline(source, usageTap(reader), res);
  } catch (error) {
    // The head is sent, so there is no status left to report with: cut the connection and let the client see it.
    if (didProviderBreak) {
      console.warn(`[gateway] stream from provider "${provider.name}" broke: ${errorMessage(error)}`);
      recordOutcome({ ok: false, error: `The answer broke off: ${errorMessage(error)}` });
    }
    res.destroy();
  } finally {
    // An answer that was cut short still cost what it had reported by then. A provider's error is not counted.
    if (upstream.ok) {
      usage.record(served, reader.result());
    }
  }
}

/**
 * Forwards one JSON request to the provider its `model` names, directly or through a pool, and pipes the answer back.
 *
 * @param call - The scope, the path under `/v1`, how to reach the provider and the pool balancer.
 * @param req - The client request, body already parsed.
 * @param res - The client response.
 * @throws An HttpError before anything is sent: 400 or 404 for the request, 503 for a pool with no enabled target,
 * 502 or 504 for the provider.
 *
 * @remarks
 * The provider's own status and body pass through untouched, errors included, and a client that goes away aborts the
 * provider request. A streamed completion is sent on with `stream_options.include_usage` on, so the provider ends the
 * stream with its token counts, unless the provider has refused the field; every answered request is counted in
 * `call.usage`. A pool target's slot is held until
 * the answer ends or the client leaves.
 */
export async function proxyToProvider(call: ProxyCall, req: Request, res: Response): Promise<void> {
  const target = upstreamTarget(call, req);
  try {
    await forwardToTarget(call, target, req, res);
  } finally {
    target.release();
  }
}
