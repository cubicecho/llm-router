// The shapes the web UI works in: what it reads from /graphql and what it sends to change a provider, workspace or
// pool, keyed by names and slugs as its routes are. Also the error envelopes the server's doors answer with.
import { z } from 'zod';
import {
  httpUrlSchema,
  MIN_LOAD_FACTOR,
  PoolAffinity,
  PoolStrategy,
  poolConfigSchema,
  poolNameSchema,
  poolTargetSchema,
  providerConfigSchema,
  providerNameSchema,
  workspaceConfigSchema,
  workspaceMemberSchema,
  workspaceSlugSchema,
} from './config.ts';
import { NAME_DEFAULTS } from './defaults.ts';
import { ErrorCode } from './wire.ts';

/** A provider as the UI reads it: its stored config without the key, plus whether one is stored. */
export const providerStatusSchema = providerConfigSchema.omit({ apiKey: true }).extend({
  /** True when an API key is stored. The key itself is write-only. */
  apiKeySet: z.boolean(),
});
/** A provider's stored config without its key. */
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

/** What the UI sends to add a provider. */
export const createProviderRequestSchema = z.object({
  /** The prefix of the provider's model ids. */
  name: providerNameSchema,
  displayName: z.string().optional(),
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  baseUrl: httpUrlSchema,
  /** Left out or empty, the provider is called without an `Authorization` header. */
  apiKey: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});
/** What the UI sends to add a provider. */
export type CreateProviderRequest = z.infer<typeof createProviderRequestSchema>;

/** What the UI sends to change a provider; an absent key is left unchanged. */
export const updateProviderRequestSchema = z.object({
  /** An empty string clears it. */
  displayName: z.string().optional(),
  /** An empty string clears it. */
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  baseUrl: httpUrlSchema.optional(),
  /** Left out, the stored key is kept. Null or an empty string removes it. */
  apiKey: z.string().nullable().optional(),
  /** Full replacement of the headers when provided. */
  headers: z.record(z.string(), z.string()).optional(),
});
/** What the UI sends to change a provider. */
export type UpdateProviderRequest = z.infer<typeof updateProviderRequestSchema>;

/** One model an endpoint serves. */
export const routedModelSchema = z.object({
  /** The id a client asks for: `<provider>/<upstreamId>`. */
  id: z.string(),
  /** The provider that serves it. */
  provider: z.string(),
  /** The model's id at the provider. */
  upstreamId: z.string(),
});
/** One model an endpoint serves. */
export type RoutedModel = z.infer<typeof routedModelSchema>;

/** A provider whose model listing failed, and so contributes nothing. */
export const skippedProviderSchema = z.object({
  provider: z.string(),
  /** Why the listing failed. */
  error: z.string(),
});
/** A provider whose model listing failed. */
export type SkippedProvider = z.infer<typeof skippedProviderSchema>;

/** The models of a provider, a workspace or the global endpoint. */
export const modelsResponseSchema = z.object({
  models: z.array(routedModelSchema),
  /** The providers left out because they could not be listed. */
  skipped: z.array(skippedProviderSchema),
});
/** The models of a provider, a workspace or the global endpoint. */
export type ModelsResponse = z.infer<typeof modelsResponseSchema>;

/** What a provider or one of its models has been asked for and has reported, since counting began. */
export const tokenUsageSchema = z.object({
  /** Requests the provider answered with a 2xx status. */
  requests: z.number().int().nonnegative(),
  /** Tokens sent to the model, as the provider reported them. */
  inputTokens: z.number().int().nonnegative(),
  /** Tokens the model produced, as the provider reported them. */
  outputTokens: z.number().int().nonnegative(),
});
/** Request and token counts. */
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

/** The usage of one model of a provider. */
export const modelUsageSchema = tokenUsageSchema.extend({
  /** The model's id at the provider. */
  upstreamId: z.string(),
});
/** The usage of one model of a provider. */
export type ModelUsage = z.infer<typeof modelUsageSchema>;

/** The usage of one day. */
export const dayUsageSchema = tokenUsageSchema.extend({
  /** The day as `YYYY-MM-DD`, in the router's own time zone. */
  day: z.string(),
});
/** The usage of one day. */
export type DayUsage = z.infer<typeof dayUsageSchema>;

/**
 * The usage of one provider: its totals, each model that has been called, and each recent day, newest first.
 * The totals are all-time, so they can exceed the sum of `days`, which only go back as far as the router keeps them.
 */
export const providerUsageSchema = tokenUsageSchema.extend({
  /** The provider's id, which a rename keeps. */
  providerId: z.string(),
  /** The provider's name. */
  provider: z.string(),
  models: z.array(modelUsageSchema),
  days: z.array(dayUsageSchema),
});
/** The usage of one provider. */
export type ProviderUsage = z.infer<typeof providerUsageSchema>;

/** The usage of one model through one workspace or pool. */
export const scopeModelUsageSchema = modelUsageSchema.extend({
  /** The id of the provider that served the model. */
  providerId: z.string(),
  /** The name of the provider that served the model. */
  provider: z.string(),
});
/** The usage of one model through one workspace or pool. */
export type ScopeModelUsage = z.infer<typeof scopeModelUsageSchema>;

/** The usage of one workspace's endpoint: its totals, each model called through it, and each recent day, newest first. */
export const workspaceUsageSchema = tokenUsageSchema.extend({
  /** The workspace's id, which a rename or a new slug keeps. */
  workspaceId: z.string(),
  /** The workspace's slug. */
  workspace: z.string(),
  models: z.array(scopeModelUsageSchema),
  days: z.array(dayUsageSchema),
});
/** The usage of one workspace's endpoint. */
export type WorkspaceUsage = z.infer<typeof workspaceUsageSchema>;

/** The usage of one pool: its totals, each target model that served it, and each recent day, newest first. */
export const poolUsageSchema = tokenUsageSchema.extend({
  /** The pool's id. */
  poolId: z.string(),
  /** The pool's name. */
  pool: z.string(),
  models: z.array(scopeModelUsageSchema),
  days: z.array(dayUsageSchema),
});
/** The usage of one pool. */
export type PoolUsage = z.infer<typeof poolUsageSchema>;

/**
 * The request and token counts: every provider that has been called, every workspace that has been called through,
 * and every pool that has been asked for.
 */
export const usageResponseSchema = z.object({
  providers: z.array(providerUsageSchema),
  workspaces: z.array(workspaceUsageSchema),
  pools: z.array(poolUsageSchema),
});
/** The request and token counts. */
export type UsageResponse = z.infer<typeof usageResponseSchema>;

/** A workspace as the UI reads it: its stored config plus the derived endpoint path. */
export const workspaceStatusSchema = workspaceConfigSchema.extend({
  /** Path of the workspace's OpenAI base URL, e.g. "/w/my-workspace/v1". */
  path: z.string(),
});
/** A workspace's stored config plus its endpoint path. */
export type WorkspaceStatus = z.infer<typeof workspaceStatusSchema>;

/** What the UI sends to create a workspace. */
export const createWorkspaceRequestSchema = z.object({
  name: z.string().min(1).max(NAME_DEFAULTS.workspaceNameMaxLength),
  /** Slug for the URL; derived from `name` when omitted. */
  slug: workspaceSlugSchema.optional(),
  enabled: z.boolean().optional(),
  description: z.string().optional(),
  /** Members keyed by provider name; only listed providers are in the workspace. */
  members: z.record(z.string(), workspaceMemberSchema).optional(),
  /** The names of the pools the workspace serves. */
  pools: z.array(poolNameSchema).optional(),
});
/** What the UI sends to create a workspace. */
export type CreateWorkspaceRequest = z.infer<typeof createWorkspaceRequestSchema>;

/** What the UI sends to change a workspace; an absent key is left unchanged. */
export const updateWorkspaceRequestSchema = z.object({
  name: z.string().min(1).max(NAME_DEFAULTS.workspaceNameMaxLength).optional(),
  /** A new slug, which moves the workspace's endpoint. A rename alone keeps it. */
  newSlug: workspaceSlugSchema.optional(),
  enabled: z.boolean().optional(),
  /** An empty string clears it. */
  description: z.string().optional(),
  /** Full replacement of the members map when provided. */
  members: z.record(z.string(), workspaceMemberSchema).optional(),
  /** Full replacement of the pool list when provided. */
  pools: z.array(poolNameSchema).optional(),
});
/** What the UI sends to change a workspace. */
export type UpdateWorkspaceRequest = z.infer<typeof updateWorkspaceRequestSchema>;

/** A pool as the UI reads it: its stored config. */
export const poolStatusSchema = poolConfigSchema;
/** A pool's stored config. */
export type PoolStatus = z.infer<typeof poolStatusSchema>;

/** What the UI sends to create a pool. */
export const createPoolRequestSchema = z.object({
  /** The model id clients ask for. */
  name: poolNameSchema,
  displayName: z.string().optional(),
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  strategy: z.enum(PoolStrategy).optional(),
  affinity: z.enum(PoolAffinity).optional(),
  /** Left out, bounded load is off. */
  maxLoadFactor: z.number().min(MIN_LOAD_FACTOR).optional(),
  targets: z.array(poolTargetSchema).optional(),
});
/** What the UI sends to create a pool. */
export type CreatePoolRequest = z.infer<typeof createPoolRequestSchema>;

/** What the UI sends to change a pool; an absent key is left unchanged. */
export const updatePoolRequestSchema = z.object({
  /** An empty string clears it. */
  displayName: z.string().optional(),
  /** An empty string clears it. */
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  strategy: z.enum(PoolStrategy).optional(),
  affinity: z.enum(PoolAffinity).optional(),
  /** Null turns bounded load off. */
  maxLoadFactor: z.number().min(MIN_LOAD_FACTOR).nullable().optional(),
  /** Full replacement of the targets when provided. */
  targets: z.array(poolTargetSchema).optional(),
});
/** What the UI sends to change a pool. */
export type UpdatePoolRequest = z.infer<typeof updatePoolRequestSchema>;

/** One target of a pool, as it stands right now. */
export const targetLoadSchema = poolTargetSchema.extend({
  /** Requests sent to it that have not finished yet. */
  inFlight: z.number().int().nonnegative(),
  /** False when its provider is missing or disabled, so the pool skips it. */
  available: z.boolean(),
  /** Why the pool skips it; null while it is available. */
  unavailableReason: z.string().nullable(),
  /** When a request sent to it last got its answer or failed, as an ISO time; null when none has since the router started. */
  lastCheckedAt: z.string().nullable(),
  /** Whether that request was answered; null when none has been sent. */
  lastOk: z.boolean().nullable(),
  /** When a request sent to it last failed, as an ISO time; null when none has. */
  lastFailureAt: z.string().nullable(),
  /** Why that request failed. */
  lastFailure: z.string().nullable(),
});
/** One target of a pool, as it stands right now. */
export type TargetLoad = z.infer<typeof targetLoadSchema>;

/** A pool's live load: each target in the pool's order. */
export const poolLoadSchema = z.object({
  targets: z.array(targetLoadSchema),
});
/** A pool's live load. */
export type PoolLoad = z.infer<typeof poolLoadSchema>;

/** The router's own status: version, uptime and counts. */
export const routerStatusSchema = z.object({
  version: z.string(),
  uptimeSeconds: z.number(),
  providerCount: z.number(),
  workspaceCount: z.number(),
});
/** The router's own status. */
export type RouterStatus = z.infer<typeof routerStatusSchema>;

/** Whether a provider found on the local network serves models, or agents each run whole on their server. */
export const lanProviderKindSchema = z.enum(['models', 'agents']);
/** What a found provider's ids are. */
export type LanProviderKind = z.infer<typeof lanProviderKindSchema>;

/** A provider another host announces on the local network: a starting point for Add provider, never added by itself. */
export const lanProviderSchema = z.object({
  /** Its mDNS instance name, such as `LLM Router on nas`. */
  name: z.string(),
  /** The announcing host's mDNS name, such as `nas.local`. */
  host: z.string(),
  baseUrl: z.string(),
  kind: lanProviderKindSchema,
  /** Names of the headers it needs, never their values. */
  requiredHeaders: z.array(z.string()),
  /** How many models it lists, or null when it wants a key first. */
  modelCount: z.number().nullable(),
});
/** A provider found on the local network. */
export type LanProvider = z.infer<typeof lanProviderSchema>;

/** What the router has found on the local network, and whether it looks (`MDNS_DISCOVER`). */
export const lanDiscoverySchema = z.object({
  enabled: z.boolean(),
  providers: z.array(lanProviderSchema),
});
/** What the router has found on the local network. */
export type LanDiscovery = z.infer<typeof lanDiscoverySchema>;

/** The error envelope of a refusal outside /v1, such as /graphql's door refusing a missing token. */
export const apiErrorSchema = z.object({
  error: z.string(),
  code: z.enum(ErrorCode),
  detail: z.string().optional(),
});
/** The error envelope of a refusal outside /v1. */
export type ApiError = z.infer<typeof apiErrorSchema>;

/** The error envelope of a non-2xx /v1 response, in OpenAI's shape so its SDKs report it. */
export const openAiErrorSchema = z.object({
  error: z.object({
    message: z.string(),
    type: z.string(),
    param: z.string().nullable(),
    code: z.string().nullable(),
  }),
});
/** The error envelope of a non-2xx /v1 response. */
export type OpenAiErrorBody = z.infer<typeof openAiErrorSchema>;
