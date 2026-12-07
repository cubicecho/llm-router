import { describe, expect, it } from 'vitest';
import { createLanProviders, disabledLanProviders, toFoundProvider } from '../lan-providers.ts';
import { fakeWatch, lanProvider } from './lan-providers.ts';

/** The router's own instance name in these tests. */
const OWN_NAME = 'LLM Router on nas';

/**
 * A holder over a fake watch.
 *
 * @param isEnabled - Whether `MDNS_DISCOVER` is on.
 * @returns The holder, the fake watch, and what was logged.
 */
function watched(isEnabled = true) {
  const fake = fakeWatch();
  const logged: string[] = [];
  const lan = createLanProviders({
    isEnabled,
    ownName: OWN_NAME,
    log: (message) => logged.push(message),
    watch: fake.watch,
  });
  return { lan, fake, logged };
}

describe('toFoundProvider', () => {
  it('offers its name, host, base URL, kind, header names and model count', () => {
    const found = toFoundProvider(
      lanProvider({ name: 'Agents on box', kind: 'agents', requiredHeaders: ['Authorization'], models: null }),
    );
    expect(found).toEqual({
      name: 'Agents on box',
      host: 'box.local',
      baseUrl: 'http://192.168.1.20:4000/v1',
      kind: 'agents',
      requiredHeaders: ['Authorization'],
      modelCount: null,
    });
    expect(toFoundProvider(lanProvider({ name: 'Ollama on box', models: ['a', 'b'] })).modelCount).toBe(2);
  });
});

describe('createLanProviders', () => {
  it('holds what comes up, in name order, until it goes down', async () => {
    const { lan, fake } = watched();
    await lan.start();
    const { onUp, onDown } = fake.handlers();
    onUp(lanProvider({ name: 'Zeta on box' }));
    onUp(lanProvider({ name: 'Alpha on box' }));
    expect(lan.list().map((found) => found.name)).toEqual(['Alpha on box', 'Zeta on box']);
    // A change is reported again, and replaces what was held.
    onUp(lanProvider({ name: 'Alpha on box', port: 5000 }));
    expect(lan.list()[0]?.baseUrl).toBe('http://192.168.1.20:5000/v1');
    onDown?.(lanProvider({ name: 'Zeta on box' }));
    expect(lan.list().map((found) => found.name)).toEqual(['Alpha on box']);
  });

  it('skips its own announcement', async () => {
    const { lan, fake } = watched();
    await lan.start();
    fake.handlers().onUp(lanProvider({ name: OWN_NAME }));
    expect(lan.list()).toEqual([]);
  });

  it('never watches while off', async () => {
    const { lan, fake } = watched(false);
    await lan.start();
    expect(lan.enabled).toBe(false);
    expect(fake.state.starts).toBe(0);
    expect(lan.list()).toEqual([]);
    expect(disabledLanProviders().enabled).toBe(false);
  });

  it('starts once, and stops for good', async () => {
    const { lan, fake } = watched();
    await Promise.all([lan.start(), lan.start()]);
    expect(fake.state.starts).toBe(1);
    fake.handlers().onUp(lanProvider({ name: 'Alpha on box' }));
    await lan.stop();
    expect(fake.state.isStopped).toBe(true);
    expect(lan.list()).toEqual([]);
    // A late report from the watch is dropped, and a start after stop does nothing.
    fake.handlers().onUp(lanProvider({ name: 'Late on box' }));
    await lan.start();
    expect(lan.list()).toEqual([]);
    expect(fake.state.starts).toBe(1);
  });

  it('logs a watch that cannot start, and serves on', async () => {
    const logged: string[] = [];
    const lan = createLanProviders({
      isEnabled: true,
      ownName: OWN_NAME,
      log: (message) => logged.push(message),
      watch: async () => {
        throw new Error('bonjour-service is not installed');
      },
    });
    await lan.start();
    expect(logged).toEqual(['could not watch the network: bonjour-service is not installed']);
    await expect(lan.stop()).resolves.toBeUndefined();
  });

  it('logs what the watch reports as an error', async () => {
    const { lan, fake, logged } = watched();
    await lan.start();
    fake.handlers().onError?.(new Error('http://192.168.1.20:4000/v1/models timed out'));
    expect(logged).toContain('http://192.168.1.20:4000/v1/models timed out');
  });
});
