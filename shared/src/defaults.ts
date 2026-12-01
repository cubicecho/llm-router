// The values the config contract falls back to or is bounded by, as plain data.
// Nothing here computes, reads the environment or imports.

/** What a new pool starts with where its form offers a value. */
export interface PoolSettings {
  /** The bounded-load factor offered when it is switched on. 1.25 lets a target run a quarter over the average. */
  suggestedLoadFactor: number;
}

/** The values a new pool is offered, frozen. */
export const POOL_DEFAULTS: Readonly<PoolSettings> = Object.freeze({
  suggestedLoadFactor: 1.25,
});

/** How long names may be. */
export interface NameSettings {
  /** Longest provider name, pool name or workspace slug, in characters. Each is a route segment or part of a model id. */
  providerNameMaxLength: number;
  /** Longest workspace display name, in characters. */
  workspaceNameMaxLength: number;
}

/** The length limits on names, frozen. */
export const NAME_DEFAULTS: Readonly<NameSettings> = Object.freeze({
  providerNameMaxLength: 64,
  workspaceNameMaxLength: 100,
});
