// Every fixed value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Settings for the HTTP doors. */
export interface HttpSettings {
  /** Port to listen on. `PORT` overrides it. */
  port: number;
  /**
   * Idle time before an inbound keep-alive connection is closed, in ms. Above the 60 s nginx and ALB hold theirs.
   * `HTTP_KEEP_ALIVE_TIMEOUT_MS` overrides it.
   */
  keepAliveTimeoutMs: number;
  /**
   * Idle time before an outbound connection is closed when the remote names none, in ms. Below the 60 s most servers
   * allow. `HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS` overrides it.
   */
  outboundKeepAliveTimeoutMs: number;
  /** Largest JSON body /graphql and /v1 accept, as `express.json` reads it. Roomy, because a chat request may carry images. */
  bodyLimit: string;
}

/** The fixed HTTP settings this build ships with. */
export const HTTP_DEFAULTS: Readonly<HttpSettings> = Object.freeze({
  port: 3000,
  keepAliveTimeoutMs: 75_000,
  outboundKeepAliveTimeoutMs: 30_000,
  bodyLimit: '32mb',
});

/** Settings for leaving Postgres. Reaching it is the kit's `DATABASE_DEFAULTS`. */
export interface PoolSettings {
  /** How long running queries get at shutdown before they are cancelled, in seconds. */
  closeTimeoutSeconds: number;
}

/** How the connection pool is closed. */
export const POOL_DEFAULTS: Readonly<PoolSettings> = Object.freeze({ closeTimeoutSeconds: 2 });

/** Settings for the calls to providers. */
export interface GatewaySettings {
  /** How long a provider may take to send response headers, in ms. `RESPONSE_TIMEOUT_MS` overrides it. */
  responseTimeoutMs: number;
  /** How long a provider's model listing is reused before it is fetched again, in seconds. */
  modelListCacheSeconds: number;
  /** How long a provider may take to answer a model listing, in ms. Short, so one dead provider does not hold up the merged list. */
  modelListTimeoutMs: number;
  /** How much of a provider's error body is passed on as detail, in characters. */
  errorBodyMaxChars: number;
  /**
   * How long a llama.cpp provider may take to answer `/props` while its listing is fetched, in ms. Shorter than the
   * listing's own, since the window is a nicety and the listing waits for it.
   */
  propsTimeoutMs: number;
}

/** The fixed gateway settings this build ships with. */
export const GATEWAY_DEFAULTS: Readonly<GatewaySettings> = Object.freeze({
  responseTimeoutMs: 600_000,
  modelListCacheSeconds: 60,
  modelListTimeoutMs: 10_000,
  errorBodyMaxChars: 500,
  propsTimeoutMs: 3_000,
});

/** Settings for counting the tokens providers report. */
export interface UsageSettings {
  /** Largest non-streamed response body read for its token counts, in bytes. A larger one is forwarded and counted as a request only. */
  maxResponseBytes: number;
  /** How many days are listed on their own, today included. Older ones are only in the totals. */
  detailDays: number;
}

/** The fixed usage settings this build ships with. */
export const USAGE_DEFAULTS: Readonly<UsageSettings> = Object.freeze({
  maxResponseBytes: 8_388_608,
  detailDays: 90,
});

/** Settings for being found on the local network. */
export interface DiscoverySettings {
  /** Whether the router announces its `/v1` over mDNS as an `_llm._tcp` models provider. `MDNS_ADVERTISE` overrides it. */
  advertise: boolean;
  /**
   * Whether the router watches the network for `_llm._tcp` providers and offers them under Add provider.
   * `MDNS_DISCOVER` overrides it.
   */
  discover: boolean;
}

/**
 * Both off: mDNS needs the host's network, a router nobody looks for has no reason to multicast, and one that looks
 * has to trust the network enough to suggest what it finds.
 */
export const DISCOVERY_DEFAULTS: Readonly<DiscoverySettings> = Object.freeze({ advertise: false, discover: false });
