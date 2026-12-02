import { describe, expect, it } from 'vitest';
import { effectiveAuth } from '../effective-auth.ts';

describe('effectiveAuth', () => {
  it('requires the token from the environment', () => {
    expect(effectiveAuth({ LLM_ROUTER_TOKEN: 'abc' })).toEqual({ enabled: true, token: 'abc' });
  });

  it('is open without a token, or on a secure local network', () => {
    expect(effectiveAuth({}).enabled).toBe(false);
    expect(effectiveAuth({ LLM_ROUTER_TOKEN: 'abc', SECURE_LOCAL_NET: 'true' }).enabled).toBe(false);
  });
});
