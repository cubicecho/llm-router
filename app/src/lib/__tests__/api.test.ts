import { ErrorCode, HttpStatus } from '@llm-router/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, getProvider, getStatus, isCallerError } from '../api.ts';

/** Answers every fetch with one fixed response. */
function answerWith(response: Response): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );
}

describe('request', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('names the operation when a 2xx answer is not JSON', async () => {
    answerWith(new Response('<html>proxy login</html>', { headers: { 'Content-Type': 'text/html' } }));

    await expect(getStatus()).rejects.toThrow('Unexpected response from RouterStatus');
  });

  it('names the operation when a 2xx answer holds neither data nor errors', async () => {
    answerWith(Response.json({ unexpected: true }));

    await expect(getStatus()).rejects.toThrow('Unexpected response from RouterStatus');
  });

  it('reads a GraphQL error’s message, code and detail', async () => {
    const error = { message: 'Taken', extensions: { code: ErrorCode.Conflict, detail: 'pick another' } };
    answerWith(Response.json({ errors: [error], data: null }));

    const thrown = await getStatus().catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(ApiRequestError);
    expect(thrown).toMatchObject({ message: 'Taken', code: ErrorCode.Conflict, detail: 'pick another' });
    expect(isCallerError(thrown)).toBe(true);
  });

  it('throws a 401 as an ApiRequestError like any other', async () => {
    const body = { error: 'Unauthorized', code: ErrorCode.Unauthenticated };
    answerWith(Response.json(body, { status: HttpStatus.Unauthorized }));

    const thrown = await getStatus().catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(ApiRequestError);
    expect(thrown).toMatchObject({ status: HttpStatus.Unauthorized, code: ErrorCode.Unauthenticated });
    expect(isCallerError(thrown)).toBe(true);
  });

  it('answers NOT_FOUND for a name no row has', async () => {
    answerWith(Response.json({ data: { provider: null } }));

    await expect(getProvider('missing')).rejects.toMatchObject({
      message: 'Provider "missing" not found',
      code: ErrorCode.NotFound,
    });
  });
});
