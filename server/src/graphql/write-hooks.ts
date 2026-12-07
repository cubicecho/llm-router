import { parseOrThrow } from '@cubicecho/server-kit/graphql';
import {
  httpUrlSchema,
  MIN_LOAD_FACTOR,
  NAME_DEFAULTS,
  poolNameSchema,
  providerNameSchema,
  workspaceSlugSchema,
} from '@llm-router/shared';
import type { OnWriteConfig, WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { z } from 'zod';

/** One written row: column values by Drizzle key. */
type Row = Record<string, unknown>;

/** The rules each table's written columns are held to. A column a write leaves out is not checked. */
export const WRITE_RULES = {
  providers: z.object({
    name: providerNameSchema,
    baseUrl: httpUrlSchema,
    headers: z.record(z.string(), z.string()),
  }),
  workspaces: z.object({
    name: z.string().min(1).max(NAME_DEFAULTS.workspaceNameMaxLength),
    slug: workspaceSlugSchema,
  }),
  pools: z.object({
    name: poolNameSchema,
    maxLoadFactor: z.number().min(MIN_LOAD_FACTOR).nullable(),
  }),
  poolTargets: z.object({ model: z.string().min(1) }),
  workspaceMembers: z.object({ models: z.array(z.string().min(1)).nullable() }),
} as const;

/**
 * Collects the rows a generated write supplies.
 *
 * @param args - The mutation's arguments.
 * @returns One row per written set.
 */
function writtenRows(args: Record<string, unknown>): Row[] {
  const { values, set } = args;
  if (values !== undefined) {
    return [values].flat() as Row[];
  }
  return set === undefined ? [] : [set as Row];
}

/**
 * Refuses a write whose columns break their table's rules, with `BAD_USER_INPUT`.
 *
 * @param rules - The table's rules.
 * @returns The `before` hook.
 */
function checkedAgainst(rules: z.ZodObject): (payload: WriteHookPayload) => void {
  const partial = rules.partial();
  return ({ args }) => {
    for (const row of writtenRows(args as Record<string, unknown>)) {
      parseOrThrow(partial, row);
    }
  };
}

/** The checks every generated write of a table runs first. */
export const writeHooks: OnWriteConfig = Object.fromEntries(
  Object.entries(WRITE_RULES).map(([table, rules]) => [table, { before: checkedAgainst(rules) }]),
);
