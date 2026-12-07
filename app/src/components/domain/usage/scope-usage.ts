import { type DayUsage, MODEL_SEPARATOR, type TokenUsage, type UsageResponse } from '@llm-router/shared';
import { useUsage } from '@/lib/queries';

/** Whose usage is shown: one provider's, what went through one workspace's endpoint, or what named one pool. */
export interface UsageScope {
  kind: 'provider' | 'workspace' | 'pool';
  /** The provider's name, the workspace's slug or the pool's name. */
  id: string;
}

/** One model's row: the id to show and its counts. */
export interface ModelRow extends TokenUsage {
  id: string;
}

/** The usage of one scope: the totals, a row per model and a row per day, newest first. */
export interface ScopeUsage {
  totals: TokenUsage;
  models: ModelRow[];
  days: DayUsage[];
}

/**
 * Reads the usage of a workspace or a pool, which spans providers.
 *
 * @param found - The workspace's or pool's entry, when there is one.
 * @returns Its usage, its models going by the id a client asks for.
 */
function acrossProviders(found: UsageResponse['workspaces' | 'pools'][number] | undefined): ScopeUsage | undefined {
  return (
    found && {
      totals: found,
      models: found.models.map((model) => ({
        ...model,
        id: `${model.provider}${MODEL_SEPARATOR}${model.upstreamId}`,
      })),
      days: found.days,
    }
  );
}

/** Reads one scope's usage out of the usage answer, by the scope's kind. */
const USAGE_BY_KIND = {
  provider: (answer, name) => {
    const found = answer.providers.find((entry) => entry.provider === name);
    return (
      found && {
        totals: found,
        models: found.models.map((model) => ({ ...model, id: model.upstreamId })),
        days: found.days,
      }
    );
  },
  // A workspace or a pool serves several providers, so its models go by the id a client asks for.
  workspace: (answer, slug) => acrossProviders(answer.workspaces.find((entry) => entry.workspace === slug)),
  pool: (answer, name) => acrossProviders(answer.pools.find((entry) => entry.pool === name)),
} satisfies Record<UsageScope['kind'], (answer: UsageResponse, id: string) => ScopeUsage | undefined>;

/** The usage query and what it holds for one scope. */
export interface ScopeUsageResult {
  query: ReturnType<typeof useUsage>;
  /** Nothing when the scope has not been called or the answer is not in yet. */
  usage: ScopeUsage | undefined;
}

/**
 * Reads one provider's, workspace's or pool's usage out of the usage answer.
 *
 * @param scope - The provider, the workspace or the pool.
 * @returns The query, and the scope's totals, models and days.
 */
export function useScopeUsage(scope: UsageScope): ScopeUsageResult {
  const query = useUsage();
  const usage = query.data === undefined ? undefined : USAGE_BY_KIND[scope.kind](query.data, scope.id);
  return { query, usage };
}
