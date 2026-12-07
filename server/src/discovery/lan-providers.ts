// Watching the local network for other `_llm._tcp` providers, so Add provider can offer them as starting points.
import type { LanProvider, ProviderKind, ProviderWatchHandlers } from '@cubicecho/provider-discovery/mdns';

export type { ProviderKind };

/** A provider another host announces, as the router offers it. Never added by the router itself. */
export interface FoundProvider {
  /** Its mDNS instance name, unique on the network, such as `LLM Router on nas`. */
  name: string;
  /** The announcing host's mDNS name, such as `nas.local`. */
  host: string;
  /** The OpenAI base URL, version path included. */
  baseUrl: string;
  /** Whether its model ids are models or agents. */
  kind: ProviderKind;
  /** Names of the headers it needs, never their values. Empty when none. */
  requiredHeaders: string[];
  /** How many models it lists, or null when it wants a key before listing. */
  modelCount: number | null;
}

/** A running watch, as `watchProviders` returns it. */
export interface LanWatch {
  stop: () => Promise<void>;
}

/** Starts watching; `watchProviders` unless a test replaces it. */
export type WatchLan = (handlers: ProviderWatchHandlers) => Promise<LanWatch>;

/** What the router holds of the network. */
export interface LanProviders {
  /** Whether `MDNS_DISCOVER` is on. */
  readonly enabled: boolean;
  /** What is on the network now, in name order. Empty while off. */
  list: () => FoundProvider[];
  /** Starts the watch when on; does nothing when off or already started. */
  start: () => Promise<void>;
  /** Stops the watch for good. */
  stop: () => Promise<void>;
}

/** What `createLanProviders` needs from boot. */
export interface LanProvidersDeps {
  /** Whether `MDNS_DISCOVER` is on. */
  isEnabled: boolean;
  /** The router's own instance name, which it sees when it also announces. */
  ownName: string;
  /** Told when the watch starts or fails, and of each endpoint that cannot be read. */
  log: (message: string) => void;
  /** Starts the watch; replaced in tests, which send no multicast. */
  watch?: WatchLan;
}

/**
 * Turns a provider found on the network into what the router offers.
 *
 * @param provider - What `watchProviders` reported.
 * @returns The offer.
 */
export function toFoundProvider(provider: LanProvider): FoundProvider {
  const { key, endpoint, connection, discovered } = provider;
  return {
    name: key,
    host: endpoint.host,
    baseUrl: connection.url,
    kind: connection.kind,
    requiredHeaders: [...connection.requiredHeaders],
    modelCount: discovered === null ? null : discovered.models.length,
  };
}

/**
 * Watches with `@cubicecho/provider-discovery`, loaded only when the switch is on.
 *
 * @param handlers - Told about providers coming, changing and going.
 * @returns The watch.
 */
const watchTheLan: WatchLan = async (handlers) => {
  const { watchProviders } = await import('@cubicecho/provider-discovery/mdns');
  return watchProviders(handlers);
};

/**
 * Holds the providers other hosts announce on the LAN, in memory, while `MDNS_DISCOVER` is on.
 *
 * @param deps - The switch, the router's own name, the log, and optionally the watch.
 * @returns The holder; `start()` at boot, `stop()` on shutdown.
 *
 * @remarks
 * Anything on the LAN can announce, so what is found is only offered: a person adds it under Add provider. The
 * router's own announcement is skipped by its instance name.
 */
export function createLanProviders(deps: LanProvidersDeps): LanProviders {
  const { isEnabled, ownName, log, watch = watchTheLan } = deps;
  const found = new Map<string, FoundProvider>();
  let running: Promise<LanWatch | undefined> | undefined;
  let isStopped = false;

  const handlers: ProviderWatchHandlers = {
    onUp: (provider) => {
      if (isStopped || provider.key === ownName) {
        return;
      }
      found.set(provider.key, toFoundProvider(provider));
    },
    onDown: (provider) => {
      found.delete(provider.key);
    },
    onError: (error) => log(error.message),
  };

  return {
    enabled: isEnabled,
    list: () => [...found.values()].sort((a, b) => a.name.localeCompare(b.name)),
    start: async () => {
      if (isEnabled === false || isStopped || running !== undefined) {
        return;
      }
      running = watch(handlers).then(
        (started) => {
          log('watching the network for providers (_llm._tcp)');
          return started;
        },
        (error: unknown) => {
          // Discovery is never a reason not to serve.
          log(`could not watch the network: ${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        },
      );
      await running;
    },
    stop: async () => {
      isStopped = true;
      found.clear();
      const started = await running;
      await started?.stop();
    },
  };
}

/**
 * A holder that never watches, for an app built without one (tests, and a router with `MDNS_DISCOVER` off).
 *
 * @returns The holder, always empty.
 */
export function disabledLanProviders(): LanProviders {
  return createLanProviders({ isEnabled: false, ownName: '', log: () => undefined });
}
