// Announcing the router's /v1 on the local network, as an `_llm._tcp` models provider.
import { hostname } from 'node:os';
import {
  type Advertisement,
  type AdvertiseOptions,
  type Advertiser,
  createAdvertiser,
  fitInstanceName,
  KIND_MODELS,
} from '@cubicecho/provider-discovery/mdns';

/** What people call the router; its instance name is this "on" the host, as the kit's `discoveryNames` builds it. */
const ROUTER_TITLE = 'LLM Router';

/** The path of the endpoint over every enabled provider. */
const API_PATH = '/v1';

/** Interfaces that only this machine can reach, as `HOST` may name them. */
const LOOPBACK_HOSTS = new Set(['localhost', '::1']);

/** What every IPv4 loopback address starts with. */
const IPV4_LOOPBACK_PREFIX = '127.';

/** What the router's advertiser needs from boot. */
export interface RouterAdvertiserDeps {
  /** Whether `MDNS_ADVERTISE` is on. */
  isEnabled: boolean;
  /** The port the router listens on. */
  port: number;
  /** The interface it binds, or undefined for every one. */
  listenHost: string | undefined;
  /** Told when the announcement starts or stops, and why it could not. */
  log: (message: string) => void;
  /** The machine's hostname; `os.hostname()` unless given. */
  host?: string;
  /** Starts one announcement; replaced in tests, which send no multicast. */
  start?: (options: AdvertiseOptions) => Promise<Advertisement>;
}

/**
 * Tells whether an interface `HOST` names can be reached only from this machine.
 *
 * @param host - The `HOST` value.
 * @returns True for `localhost`, `::1` and any `127.x.x.x`.
 */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host) || host.startsWith(IPV4_LOOPBACK_PREFIX);
}

/**
 * The router's mDNS instance name, unique per host: `LLM Router on <host>`, as one DNS label.
 *
 * @param [host] - The machine's hostname.
 * @returns The name, through `fitInstanceName` (a dot becomes `-`, and a name over 63 bytes is cut and hashed).
 */
export function routerInstanceName(host: string = hostname()): string {
  return fitInstanceName(`${ROUTER_TITLE} on ${host}`);
}

/**
 * What the router announces: its `/v1`, whose model ids are models (`<provider>/<id>` or a pool).
 *
 * @param port - The port the router listens on.
 * @param [host] - The machine's hostname.
 * @returns The options for the one announcement.
 *
 * @remarks
 * No header is named, because the router checks no key until #21; name `Authorization` here when it does. It serves
 * plain HTTP, so the TLS flag stays off.
 */
export function routerEndpoint(port: number, host?: string): AdvertiseOptions {
  return { name: routerInstanceName(host), port, path: API_PATH, kind: KIND_MODELS };
}

/**
 * The advertiser of the router's `/v1`, announcing while `MDNS_ADVERTISE` is on and the router is reachable from the
 * LAN. Nothing is announced until the first `sync()`.
 *
 * @param deps - The switch, the port and interface, the log, and optionally the hostname and announcer.
 * @returns The advertiser; `sync()` after listening, `close()` first on shutdown.
 */
export function createRouterAdvertiser(deps: RouterAdvertiserDeps): Advertiser {
  const { isEnabled, port, listenHost, log, host, start } = deps;
  // A router bound to loopback can't be reached from the LAN, so announcing it would only mislead.
  const isLanReachable = listenHost === undefined || isLoopbackHost(listenHost) === false;
  return createAdvertiser({
    isWanted: () => isEnabled && isLanReachable,
    endpoints: () => [routerEndpoint(port, host)],
    log,
    ...(start === undefined ? {} : { start }),
  });
}
