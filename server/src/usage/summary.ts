import type { DayUsage, ScopeModelUsage, TokenUsage, UsageResponse } from '@llm-router/shared';
import { eq, sql } from 'drizzle-orm';
import { USAGE_DEFAULTS } from '../core/defaults.ts';
import type { DB } from '../db/client.ts';
import { pools, providers, usage, workspaces } from '../db/schema.ts';
import { oldestDetailDay } from './day.ts';

/** The counts of one model through one endpoint on one day. */
interface UsageLine extends TokenUsage {
  /** Null for counts too old to have kept their day. */
  day: string | null;
  /** Null for the global endpoint and for a deleted workspace. */
  workspaceId: string | null;
  /** The workspace's slug; null when `workspaceId` is. */
  workspace: string | null;
  /** Null for a model asked for directly and for a deleted pool. */
  poolId: string | null;
  /** The pool's name; null when `poolId` is. */
  pool: string | null;
  providerId: string;
  /** The provider's name. */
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

/** One group of lines, and the name it is listed under. */
interface Named {
  id: string;
  name: string;
  lines: NonEmpty<UsageLine>;
}

/**
 * Sorts lines into groups by an id, listed by name, so a rename keeps a group's counts together.
 *
 * @param lines - The lines.
 * @param idOf - Names a line's group; null leaves the line out.
 * @param nameOf - The group's name, read from any of its lines.
 * @returns The groups, in name order.
 */
function groupById(
  lines: readonly UsageLine[],
  idOf: (line: UsageLine) => string | null,
  nameOf: (line: UsageLine) => string | null,
): Named[] {
  return groupBy(lines, idOf)
    .map(([id, ofId]) => ({ id, name: nameOf(ofId[0]) ?? id, lines: ofId }))
    .sort((left, right) => left.name.localeCompare(right.name));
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
function modelsOf(lines: readonly UsageLine[]): ScopeModelUsage[] {
  return groupBy(lines, (line) => JSON.stringify([line.provider, line.upstreamId])).map(([, ofModel]) => {
    const [{ providerId, provider, upstreamId }] = ofModel;
    return { providerId, provider, upstreamId, ...sumUsage(ofModel) };
  });
}

/**
 * Adds up one workspace's or pool's lines.
 *
 * @param group - The lines.
 * @param oldestDay - The first day listed on its own.
 * @returns Its totals, its models with the provider of each, and its recent days.
 */
function scopeSummary({ lines }: Named, oldestDay: string) {
  return { ...sumUsage(lines), models: modelsOf(lines), days: daysOf(lines, oldestDay) };
}

/**
 * Reads the counts.
 *
 * @param db - Read for the usage rows.
 * @param [now] - Tells the time, which decides the days that are listed on their own.
 * @returns Every provider that has been called, every workspace that has been called through and every pool that
 * has been asked for, each in name order with its id, its totals, its models and its recent days. A deleted workspace's
 * or pool's counts stay under their provider only.
 */
export async function readUsage(db: DB, now: Date = new Date()): Promise<UsageResponse> {
  const lines = await db
    .select({
      day: usage.day,
      workspaceId: usage.workspaceId,
      workspace: workspaces.slug,
      poolId: usage.poolId,
      pool: pools.name,
      providerId: usage.providerId,
      provider: providers.name,
      upstreamId: usage.model,
      requests: sql<string>`sum(${usage.requests})`.mapWith(Number),
      inputTokens: sql<string>`sum(${usage.inputTokens})`.mapWith(Number),
      outputTokens: sql<string>`sum(${usage.outputTokens})`.mapWith(Number),
    })
    .from(usage)
    .innerJoin(providers, eq(usage.providerId, providers.id))
    .leftJoin(workspaces, eq(usage.workspaceId, workspaces.id))
    .leftJoin(pools, eq(usage.poolId, pools.id))
    .groupBy(
      usage.day,
      usage.workspaceId,
      workspaces.slug,
      usage.poolId,
      pools.name,
      usage.providerId,
      providers.name,
      usage.model,
    );
  const oldestDay = oldestDetailDay(now, USAGE_DEFAULTS.detailDays);
  return {
    providers: groupById(
      lines,
      (line) => line.providerId,
      (line) => line.provider,
    ).map((group) => ({
      providerId: group.id,
      provider: group.name,
      ...sumUsage(group.lines),
      models: modelsOf(group.lines).map(({ provider: _provider, providerId: _providerId, ...model }) => model),
      days: daysOf(group.lines, oldestDay),
    })),
    workspaces: groupById(
      lines,
      (line) => line.workspaceId,
      (line) => line.workspace,
    ).map((group) => ({
      workspaceId: group.id,
      workspace: group.name,
      ...scopeSummary(group, oldestDay),
    })),
    pools: groupById(
      lines,
      (line) => line.poolId,
      (line) => line.pool,
    ).map((group) => ({
      poolId: group.id,
      pool: group.name,
      ...scopeSummary(group, oldestDay),
    })),
  };
}
