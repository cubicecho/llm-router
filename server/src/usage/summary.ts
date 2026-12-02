import type { DayUsage, TokenUsage, UsageResponse, WorkspaceModelUsage } from '@llm-router/shared';
import { eq, sql } from 'drizzle-orm';
import { USAGE_DEFAULTS } from '../core/defaults.ts';
import type { DB } from '../db/client.ts';
import { providers, usage, workspaces } from '../db/schema.ts';
import { oldestDetailDay } from './day.ts';

/** The counts of one model through one endpoint on one day. */
interface UsageLine extends TokenUsage {
  /** Null for counts too old to have kept their day. */
  day: string | null;
  /** The workspace's slug; null for the global endpoint. */
  workspace: string | null;
  provider: string;
  upstreamId: string;
}

/** The counts of nothing, which every sum starts from. */
const NO_USAGE: TokenUsage = { requests: 0, inputTokens: 0, outputTokens: 0 };

/** A list that holds at least one item. */
type NonEmpty<T> = [T, ...T[]];

/**
 * Adds up counts.
 *
 * @param counts - The counts to add.
 * @returns Their sum, holding only the counts; all zeros for none.
 */
function sumUsage(counts: readonly TokenUsage[]): TokenUsage {
  return counts.reduce<TokenUsage>(
    (left, right) => ({
      requests: left.requests + right.requests,
      inputTokens: left.inputTokens + right.inputTokens,
      outputTokens: left.outputTokens + right.outputTokens,
    }),
    NO_USAGE,
  );
}

/**
 * Sorts lines into groups.
 *
 * @param lines - The lines.
 * @param groupOf - Names a line's group; null leaves the line out.
 * @returns The groups, by name, in name order. No group is empty.
 */
function groupBy(
  lines: readonly UsageLine[],
  groupOf: (line: UsageLine) => string | null,
): [string, NonEmpty<UsageLine>][] {
  const groups = new Map<string, NonEmpty<UsageLine>>();
  for (const line of lines) {
    const group = groupOf(line);
    if (group !== null) {
      const before = groups.get(group);
      groups.set(group, before ? [...before, line] : [line]);
    }
  }
  return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
}

/**
 * Adds lines up by day.
 *
 * @param lines - The lines of one provider or workspace.
 * @param oldestDay - The first day listed on its own.
 * @returns One entry per recent day, newest first.
 */
function daysOf(lines: readonly UsageLine[], oldestDay: string): DayUsage[] {
  const recent = lines.filter(({ day }) => day !== null && day >= oldestDay);
  return groupBy(recent, (line) => line.day)
    .map(([day, ofDay]) => ({ day, ...sumUsage(ofDay) }))
    .reverse();
}

/**
 * Adds lines up by model.
 *
 * @param lines - The lines of one provider or workspace.
 * @returns One entry per provider and model, in that order.
 */
function modelsOf(lines: readonly UsageLine[]): WorkspaceModelUsage[] {
  return groupBy(lines, (line) => JSON.stringify([line.provider, line.upstreamId])).map(([, ofModel]) => {
    const [{ provider, upstreamId }] = ofModel;
    return { provider, upstreamId, ...sumUsage(ofModel) };
  });
}

/**
 * Reads the counts.
 *
 * @param db - Read for the usage rows.
 * @param [now] - Tells the time, which decides the days that are listed on their own.
 * @returns Every provider that has been called and every workspace that has been called through, each in name order
 * with its totals, its models and its recent days.
 */
export async function readUsage(db: DB, now: Date = new Date()): Promise<UsageResponse> {
  const lines = await db
    .select({
      day: usage.day,
      workspace: workspaces.slug,
      provider: providers.name,
      upstreamId: usage.model,
      requests: sql<string>`sum(${usage.requests})`.mapWith(Number),
      inputTokens: sql<string>`sum(${usage.inputTokens})`.mapWith(Number),
      outputTokens: sql<string>`sum(${usage.outputTokens})`.mapWith(Number),
    })
    .from(usage)
    .innerJoin(providers, eq(usage.providerId, providers.id))
    .leftJoin(workspaces, eq(usage.workspaceId, workspaces.id))
    .groupBy(usage.day, workspaces.slug, providers.name, usage.model);
  const oldestDay = oldestDetailDay(now, USAGE_DEFAULTS.detailDays);
  return {
    providers: groupBy(lines, (line) => line.provider).map(([provider, ofProvider]) => ({
      provider,
      ...sumUsage(ofProvider),
      models: modelsOf(ofProvider).map(({ provider: _provider, ...model }) => model),
      days: daysOf(ofProvider, oldestDay),
    })),
    workspaces: groupBy(lines, (line) => line.workspace).map(([workspace, ofWorkspace]) => ({
      workspace,
      ...sumUsage(ofWorkspace),
      models: modelsOf(ofWorkspace),
      days: daysOf(ofWorkspace, oldestDay),
    })),
  };
}
