// The one module that reads `process.env`. Every getter reads at call time and takes the environment as an
// argument, so a test passes its own.
import path from 'node:path';
import { DATABASE_DEFAULTS } from '@cubicecho/server-kit/db';
import { GATEWAY_DEFAULTS, HTTP_DEFAULTS } from '../core/defaults.ts';

/** The token `.env.example` ships with, which protects nothing once it is public. */
const PLACEHOLDER_TOKEN = 'change-me';

/** The highest TCP port number. */
const MAX_PORT = 65_535;

/** Where config lives when `DATA_DIR` is unset. */
const DEFAULT_DATA_DIR = './data';

/** The `NODE_ENV` of a production run. */
const NODE_ENV_PRODUCTION = 'production';

/** The values of a switch variable that turn it on. */
const TRUTHY_ENV = new Set(['1', 'true', 'yes', 'on']);

/**
 * Reads a millisecond duration from an env value.
 *
 * @param value - Raw env value.
 * @param fallback - Used when the value is unset, not a whole number, or below `min`.
 * @param min - Smallest accepted value.
 * @returns The duration in ms.
 */
function envMs(value: string | undefined, fallback: number, min: number): number {
  const parsed = Number(value?.trim() || Number.NaN);
  const isAccepted = Number.isInteger(parsed) && parsed >= min;
  return isAccepted ? parsed : fallback;
}

/**
 * Where a 1.x router kept its files, which are imported once: `DATA_DIR`, or `./data`.
 *
 * @param [env] - The process environment.
 * @returns The absolute path.
 */
export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.DATA_DIR ?? DEFAULT_DATA_DIR);
}

/**
 * The port to listen on: `PORT`, or the default.
 *
 * @param [env] - The process environment.
 * @returns The port number.
 * @throws When `PORT` is set to something that is not a port number.
 */
export function listenPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT;
  const isUnset = raw === undefined || raw === '';
  if (isUnset) {
    return HTTP_DEFAULTS.port;
  }
  const port = Number(raw);
  const isPort = Number.isInteger(port) && port >= 0 && port <= MAX_PORT;
  if (isPort === false) {
    throw new Error(`PORT is "${raw}", which is not a port number. Set it to a whole number from 0 to ${MAX_PORT}.`);
  }
  return port;
}

/**
 * The interface to bind: `HOST`.
 *
 * @param [env] - The process environment.
 * @returns The host, or undefined to bind every interface.
 */
export function listenHost(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.HOST || undefined;
}

/**
 * Whether `SECURE_LOCAL_NET` has turned bearer auth off for /graphql and /v1. For a trusted local network where minting and passing tokens is not worth it.
 *
 * @param [env] - The process environment.
 * @returns True when the variable is set to a truthy value.
 */
export function authDisabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.SECURE_LOCAL_NET;
  return value !== undefined && TRUTHY_ENV.has(value.trim().toLowerCase());
}

/**
 * The bearer token from `LLM_ROUTER_TOKEN`. Without one, the router is open.
 *
 * @param [env] - The process environment.
 * @returns The token, or undefined when the variable is unset or empty (compose passes an unset variable as '').
 */
export function envToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.LLM_ROUTER_TOKEN || undefined;
}

/**
 * Idle time before an inbound keep-alive connection is closed: `HTTP_KEEP_ALIVE_TIMEOUT_MS`, or the default.
 *
 * @param [env] - The process environment. `0` never closes an idle connection.
 * @returns The timeout in ms.
 */
export function keepAliveTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return envMs(env.HTTP_KEEP_ALIVE_TIMEOUT_MS, HTTP_DEFAULTS.keepAliveTimeoutMs, 0);
}

/**
 * Idle time before an outbound connection is closed: `HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS`, or the default.
 *
 * @param [env] - The process environment. The default applies when the value is not a positive whole number.
 * @returns The timeout in ms.
 */
export function outboundKeepAliveTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return envMs(env.HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS, HTTP_DEFAULTS.outboundKeepAliveTimeoutMs, 1);
}

/**
 * Refuses to start with the placeholder token from `.env.example`.
 *
 * @param [env] - The process environment.
 * @throws When `LLM_ROUTER_TOKEN` is the placeholder and auth is on.
 */
export function refusePlaceholderToken(env: NodeJS.ProcessEnv = process.env): void {
  const isPlaceholderInUse = env.LLM_ROUTER_TOKEN === PLACEHOLDER_TOKEN && authDisabledByEnv(env) === false;
  if (isPlaceholderInUse) {
    throw new Error(
      `LLM_ROUTER_TOKEN is still the placeholder "${PLACEHOLDER_TOKEN}" from .env.example. ` +
        'Set it to a long random value (openssl rand -hex 32), or remove it to run open on a trusted network.',
    );
  }
}

/**
 * Where Postgres is: `DATABASE_URL`.
 *
 * @param [env] - The process environment.
 * @returns The URL.
 * @throws When it is unset.
 */
export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL ?? '';
  if (url === '') {
    throw new Error(
      'DATABASE_URL is required, for example postgres://llm_router:llm_router@localhost:5440/llm_router. ' +
        'Run `npm run db:up` for a local Postgres. Config files from a 1.x router are imported on the first start.',
    );
  }
  return url;
}

/**
 * How long boot waits for Postgres: `DB_CONNECT_TIMEOUT_MS`, or the kit's default.
 *
 * @param [env] - The process environment.
 * @returns The timeout in ms.
 */
export function dbConnectTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return envMs(env.DB_CONNECT_TIMEOUT_MS, DATABASE_DEFAULTS.connectTimeoutMs, 1);
}

/**
 * Whether this is a production run, where TLS to a remote Postgres is insisted on.
 *
 * @param [env] - The process environment.
 * @returns True when `NODE_ENV` is "production".
 */
export function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === NODE_ENV_PRODUCTION;
}

/**
 * How long a provider may take to send response headers: `RESPONSE_TIMEOUT_MS`, or the default. A stream that has
 * started is never cut by it.
 *
 * @param [env] - The process environment.
 * @returns The timeout in ms.
 */
export function responseTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return envMs(env.RESPONSE_TIMEOUT_MS, GATEWAY_DEFAULTS.responseTimeoutMs, 1);
}

/**
 * The extra browser origins allowed to reach /v1: `ALLOWED_ORIGINS`, separated by commas. Loopback always may.
 *
 * @param [env] - The process environment.
 * @returns The origins.
 */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
}
