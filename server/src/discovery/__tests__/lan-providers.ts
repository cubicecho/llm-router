import type { LanProvider, ProviderKind, ProviderWatchHandlers } from '@cubicecho/provider-discovery/mdns';
import type { WatchLan } from '../lan-providers.ts';

/** What a found provider is built from in a test. */
export interface FakeProvider {
  name: string;
  host?: string;
  port?: number;
  kind?: ProviderKind;
  requiredHeaders?: string[];
  /** Its model ids, or null when it wants a key before listing. */
  models?: string[] | null;
}

/**
 * Builds a provider as `watchProviders` reports one, without any network.
 *
 * @param fake - Its name, and what to change from an open models provider on port 4000 of `box.local`.
 * @returns The provider.
 */
export function lanProvider(fake: FakeProvider): LanProvider {
  const { name, host = 'box.local', port = 4000, kind = 'models', requiredHeaders = [], models = ['small'] } = fake;
  const origin = `http://192.168.1.20:${port}`;
  const url = `${origin}/v1`;
  return {
    key: name,
    endpoint: {
      name,
      host,
      port,
      addresses: ['192.168.1.20'],
      origin,
      url,
      txt: { path: '/v1', tls: false, apis: ['openai-chat'], kind, requiredHeaders },
    },
    discovered: models === null ? null : { url, models: models.map((id) => ({ id })) },
    connection: { url, kind, requiredHeaders },
  } as LanProvider;
}

/**
 * A watch that sends nothing: the test reports providers through the handlers it was started with.
 *
 * @returns The watch to inject, the handlers once started, and whether it was stopped.
 */
export function fakeWatch() {
  const state: { handlers?: ProviderWatchHandlers; isStopped: boolean; starts: number } = {
    isStopped: false,
    starts: 0,
  };
  const watch: WatchLan = async (handlers) => {
    state.handlers = handlers;
    state.starts += 1;
    return {
      stop: async () => {
        state.isStopped = true;
      },
    };
  };
  const handlers = (): ProviderWatchHandlers => {
    if (state.handlers === undefined) {
      throw new Error('The watch was not started');
    }
    return state.handlers;
  };
  return { watch, state, handlers };
}
