import { authDisabledByEnv, envToken } from './env.ts';

/** The auth in force for a request. */
export interface AuthConfig {
  /** False lets every request through. */
  enabled: boolean;
  /** The bearer token to match; null while auth is off for want of one. */
  token: string | null;
}

/**
 * Resolves the auth in force. It goes in #21.
 *
 * @param [env] - Read for `LLM_ROUTER_TOKEN`, without which the router is open, and `SECURE_LOCAL_NET`, which opens it.
 * @returns Whether auth is on, and the token to match.
 */
export function effectiveAuth(env?: NodeJS.ProcessEnv): AuthConfig {
  const token = envToken(env) ?? null;
  return { enabled: token !== null && authDisabledByEnv(env) === false, token };
}
