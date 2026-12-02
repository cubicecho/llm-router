// The shapes of providers, pools and workspaces, as the UI reads them and as a 1.x router's files held them.
import { z } from 'zod';
import { NAME_DEFAULTS } from './defaults.ts';

/** Splits a routed model id into its provider and the provider's own id: `<provider>/<model>`. */
export const MODEL_SEPARATOR = '/';

/** A provider name is the prefix of its model ids; it never holds a slash. */
export const providerNameSchema = z
  .string()
  .min(1)
  .max(NAME_DEFAULTS.providerNameMaxLength)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, 'lowercase alphanumerics, dots, dashes, underscores; must start alphanumeric');

/**
 * A workspace slug is its route segment at /w/<slug>/v1.
 *
 * @remarks
 * It follows the same rule as a provider name, so `slugify` serves both.
 */
export const workspaceSlugSchema = providerNameSchema;

/** An http or https URL. */
export const httpUrlSchema = z.url({ protocol: /^https?$/ });

/** One OpenAI-compatible model server. */
export const providerConfigSchema = z
  .object({
    name: providerNameSchema,
    displayName: z.string().optional(),
    description: z.string().optional(),
    /** Disable to drop the provider's models from every endpoint without deleting it. */
    enabled: z.boolean().default(true),
    /** The provider's OpenAI base URL, as an SDK's `base_url` takes it, e.g. https://api.openai.com/v1 */
    baseUrl: httpUrlSchema,
    /** Sent upstream as `Authorization: Bearer <apiKey>`. Plaintext; it is never served back. */
    apiKey: z.string().min(1).optional(),
    /** Extra headers sent upstream on every request; one named like a default header replaces it. */
    headers: z.record(z.string(), z.string()).default({}),
  })
  .loose();

/** One provider's stored config. */
export type ProviderConfig = z.infer<typeof providerConfigSchema>;

/** A pool's name is the model id clients ask for; it never holds a slash, so it is never a provider's model id. */
export const poolNameSchema = providerNameSchema;

/** How a pool picks a target when no sticky key decides. */
export const PoolStrategy = {
  /** Each target in turn. */
  RoundRobin: 'round-robin',
  /** The target with the fewest requests in flight; ties go to the earliest listed. */
  LeastBusy: 'least-busy',
  /** Any target, at random. */
  Random: 'random',
} as const;
/** How a pool picks a target when no sticky key decides. */
export type PoolStrategy = (typeof PoolStrategy)[keyof typeof PoolStrategy];

/** Whether a pool keeps requests that share a key on the same target. */
export const PoolAffinity = {
  /** Every request is placed by the strategy. */
  None: 'none',
  /** Requests that share a key go to the same target, so its prompt cache is reused. */
  Sticky: 'sticky',
} as const;
/** Whether a pool keeps requests that share a key on the same target. */
export type PoolAffinity = (typeof PoolAffinity)[keyof typeof PoolAffinity];

/** The smallest bounded-load factor: below 1 no target could ever take a request. */
export const MIN_LOAD_FACTOR = 1;

/** One place a pool can send a request: a provider and the model's id at that provider. */
export const poolTargetSchema = z
  .object({
    provider: providerNameSchema,
    /** The model's id at the provider. */
    model: z.string().min(1),
  })
  .loose();

/** One place a pool can send a request. */
export type PoolTarget = z.infer<typeof poolTargetSchema>;

/** One model id served by several targets. */
export const poolConfigSchema = z
  .object({
    name: poolNameSchema,
    displayName: z.string().optional(),
    description: z.string().optional(),
    /** Disable to drop the pool from every endpoint without deleting it. */
    enabled: z.boolean().default(true),
    strategy: z.enum(PoolStrategy).default(PoolStrategy.LeastBusy),
    affinity: z.enum(PoolAffinity).default(PoolAffinity.Sticky),
    /**
     * Bounded load: a sticky request skips a target running more than this times the pool's average in-flight load.
     * Left out, a sticky request always goes to its own target.
     */
    maxLoadFactor: z.number().min(MIN_LOAD_FACTOR).optional(),
    targets: z.array(poolTargetSchema).default([]),
  })
  .loose();

/** One pool's stored config. */
export type PoolConfig = z.infer<typeof poolConfigSchema>;

/** A provider's participation in a workspace. */
export const workspaceMemberSchema = z
  .object({
    /** Include this provider in the workspace. Absent members are not in the workspace. */
    enabled: z.boolean().default(true),
    /** The provider's own model ids this workspace exposes. Left out, it exposes every model the provider lists. */
    models: z.array(z.string().min(1)).optional(),
  })
  .loose();

/** A named aggregate exposing a chosen subset of providers at /w/<slug>/v1. */
export const workspaceConfigSchema = z
  .object({
    /** Human-facing display name. */
    name: z.string().min(1).max(NAME_DEFAULTS.workspaceNameMaxLength),
    /** URL slug — the route segment at /w/<slug>/v1. */
    slug: workspaceSlugSchema,
    /** Disable to 404 the workspace's endpoint without deleting it. */
    enabled: z.boolean().default(true),
    description: z.string().optional(),
    /** Members keyed by provider name. Only listed providers are in the workspace. */
    members: z.record(z.string(), workspaceMemberSchema).default({}),
    /** The names of the pools the workspace serves, whatever its members. */
    pools: z.array(poolNameSchema).default([]),
  })
  .loose();

/** A provider's participation in a workspace. */
export type WorkspaceMember = z.infer<typeof workspaceMemberSchema>;
/** One workspace's stored config. */
export type WorkspaceConfig = z.infer<typeof workspaceConfigSchema>;

/**
 * Cuts text down to the characters a provider name may hold.
 *
 * @param text - Any text.
 * @returns Lower-cased text with each run of other characters turned into one dash and leading non-alphanumerics
 * dropped; may be empty, and is not length-limited.
 */
function toNameChars(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '');
}

/**
 * Derives a URL slug or a provider name from a display name.
 *
 * @param name - The display name.
 * @returns A value `providerNameSchema` and `workspaceSlugSchema` accept, or an empty string when the name has no usable characters.
 */
export function slugify(name: string): string {
  return toNameChars(name)
    .replace(/[-.]+$/, '') // no trailing dash/dot
    .slice(0, NAME_DEFAULTS.providerNameMaxLength);
}
