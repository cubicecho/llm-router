import { type AdvertiseOptions, KIND_MODELS } from '@cubicecho/provider-discovery/mdns';
import { describe, expect, it } from 'vitest';
import {
  createRouterAdvertiser,
  isLoopbackHost,
  type RouterAdvertiserDeps,
  routerEndpoint,
  routerInstanceName,
} from '../advertiser.ts';

/** The port the tests pretend the router listens on. */
const PORT = 3000;

/**
 * An advertiser whose announcements are recorded instead of sent.
 *
 * @param overrides - What to change from an enabled router on every interface of `nas`.
 * @returns The advertiser, and what it started and stopped.
 */
function recordedAdvertiser(overrides: Partial<RouterAdvertiserDeps> = {}) {
  const started: AdvertiseOptions[] = [];
  const stopped: string[] = [];
  const advertiser = createRouterAdvertiser({
    isEnabled: true,
    port: PORT,
    listenHost: undefined,
    host: 'nas',
    log: () => undefined,
    start: async (options) => {
      started.push(options);
      return {
        stop: async () => {
          stopped.push(options.name);
        },
      };
    },
    ...overrides,
  });
  return { advertiser, started, stopped };
}

describe('routerInstanceName', () => {
  it('is "LLM Router on <host>", as one DNS label', () => {
    expect(routerInstanceName('nas')).toBe('LLM Router on nas');
    expect(routerInstanceName('nas.lan')).toBe('LLM Router on nas-lan');
  });

  it('shortens a name over 63 bytes', () => {
    expect(new TextEncoder().encode(routerInstanceName('h'.repeat(80))).length).toBeLessThanOrEqual(63);
  });
});

describe('routerEndpoint', () => {
  it('announces /v1 as models, over plain HTTP, with no header to send', () => {
    const endpoint = routerEndpoint(PORT, 'nas');
    expect(endpoint).toEqual({ name: 'LLM Router on nas', port: PORT, path: '/v1', kind: KIND_MODELS });
  });
});

describe('isLoopbackHost', () => {
  it('is true only for interfaces the LAN cannot reach', () => {
    for (const host of ['localhost', '127.0.0.1', '127.1.2.3', '::1']) {
      expect(isLoopbackHost(host)).toBe(true);
    }
    for (const host of ['0.0.0.0', '::', '192.168.1.10']) {
      expect(isLoopbackHost(host)).toBe(false);
    }
  });
});

describe('createRouterAdvertiser', () => {
  it('announces nothing before the first sync', () => {
    const { started } = recordedAdvertiser();
    expect(started).toEqual([]);
  });

  it('announces /v1 once on sync while MDNS_ADVERTISE is on, and stops it on close', async () => {
    const { advertiser, started, stopped } = recordedAdvertiser();
    await advertiser.sync();
    await advertiser.sync();
    expect(started).toEqual([expect.objectContaining(routerEndpoint(PORT, 'nas'))]);
    await advertiser.close();
    expect(stopped).toEqual(['LLM Router on nas']);
  });

  it('announces nothing while MDNS_ADVERTISE is off', async () => {
    const { advertiser, started } = recordedAdvertiser({ isEnabled: false });
    await advertiser.sync();
    expect(started).toEqual([]);
  });

  it('announces nothing when the router listens on loopback only', async () => {
    const { advertiser, started } = recordedAdvertiser({ listenHost: '127.0.0.1' });
    await advertiser.sync();
    expect(started).toEqual([]);
  });

  it('announces when the router binds a LAN interface', async () => {
    const { advertiser, started } = recordedAdvertiser({ listenHost: '0.0.0.0' });
    await advertiser.sync();
    expect(started).toHaveLength(1);
  });
});
