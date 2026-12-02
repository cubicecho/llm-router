import type { RequestHandler, Response } from 'express';
import { forbidden, type HttpError, sendError } from '../core/errors.ts';

/** Writes a refusal in the envelope the path's callers expect. */
export type ErrorResponder = (res: Response, error: HttpError) => void;

/** The host names of this machine, as `URL` reports them. */
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Tells whether an origin is a loopback one, which a remote attacker cannot forge.
 *
 * @param origin - An `Origin` header value.
 * @returns True for localhost, 127.0.0.1 or ::1 on any port; false for anything else, an unparsable value included.
 */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return LOOPBACK_HOSTNAMES.has(hostname);
  } catch {
    return false;
  }
}

/**
 * Builds the DNS-rebinding guard for /v1, which rejects a disallowed `Origin` with 403.
 *
 * @param getAllowedOrigins - The operator-configured origins, read on every request.
 * @param [reject] - Writes the refusal.
 * @returns Middleware that passes requests with no Origin, a loopback one or an allowed one.
 *
 * @remarks
 * Browsers attach an `Origin` header a page cannot spoof, so a rebound request from a malicious site carries that
 * site's origin. Native OpenAI clients send no Origin at all.
 */
export function createOriginMiddleware(
  getAllowedOrigins: () => string[],
  reject: ErrorResponder = sendError,
): RequestHandler {
  return (req, res, next) => {
    const header = req.headers.origin;
    const origin = Array.isArray(header) ? header[0] : header;
    const hasOrigin = origin !== undefined && origin !== '';
    const isAllowed = hasOrigin === false || isLoopbackOrigin(origin) || getAllowedOrigins().includes(origin);
    if (isAllowed) {
      next();
      return;
    }
    reject(res, forbidden(`Origin "${origin}" is not allowed`));
  };
}
