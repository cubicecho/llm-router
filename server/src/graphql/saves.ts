// One mutation per save of a provider, workspace or pool: the row and its key, members, pools or targets are written
// in one transaction, so a save that fails anywhere leaves nothing of itself behind.

import { badInput, parseOrThrow } from '@cubicecho/server-kit/graphql';
import { PoolAffinity, PoolStrategy } from '@llm-router/shared';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { z } from 'zod';
import type { DB, Transaction } from '../db/client.ts';
import { pools, providers, workspaces } from '../db/schema.ts';
import type { Context } from './context.ts';
import { constraintError } from './database-errors.ts';
import {
  poolIdsByName,
  providerIdsByName,
  replacePoolTargets,
  replaceWorkspaceMembers,
  replaceWorkspacePools,
} from './links.ts';
import { field, found, objectType } from './router-fields.ts';
import { WRITE_RULES } from './write-hooks.ts';

const SAVES_SDL = parse(`
  "A provider's columns, for saveProvider. On a change, one left out is kept; null clears a nullable one."
  input SaveProviderInput {
    name: String
    displayName: String
    description: String
    enabled: Boolean
    baseUrl: String
    headers: JSON
  }
  "A workspace's columns, for saveWorkspace. On a change, one left out is kept: a rename keeps the slug."
  input SaveWorkspaceInput {
    name: String
    slug: String
    description: String
    enabled: Boolean
  }
  "A pool's columns, for savePool. On a change, one left out is kept; a null maxLoadFactor turns bounded load off."
  input SavePoolInput {
    name: String
    displayName: String
    description: String
    enabled: Boolean
    strategy: PoolsStrategyEnum
    affinity: PoolsAffinityEnum
    maxLoadFactor: Float
  }
  "One provider's place in a workspace, by the provider's name."
  input SaveMemberInput {
    provider: String!
    enabled: Boolean = true
    "The provider's model ids the workspace exposes. Left out, all of them."
    models: [String!]
  }
  "One place a pool can send a request, by the provider's name."
  input SaveTargetInput {
    provider: String!
    "The model's id at the provider."
    model: String!
  }

  extend type Mutation {
    """
    Creates a provider, or changes the one named name, with its API key, in one transaction. A new provider needs a
    name and a baseUrl. apiKey left out keeps the stored key; null or empty removes it. The key is never served back.
    """
    saveProvider(name: String, values: SaveProviderInput!, apiKey: String): Provider!
    """
    Creates a workspace, or changes the one whose slug is slug, with its members and pools, in one transaction. A new
    workspace needs a name and a slug. members or pools left out are kept; given, they replace the workspace's whole.
    """
    saveWorkspace(slug: String, values: SaveWorkspaceInput!, members: [SaveMemberInput!], pools: [String!]): Workspace!
    """
    Creates a pool, or changes the one named name, with its targets, in one transaction. A new pool needs a name.
    targets left out are kept; given, they replace the pool's whole, in this order.
    """
    savePool(name: String, values: SavePoolInput!, targets: [SaveTargetInput!]): Pool!
  }
`);

/** A nullable text column, as a save may send it. */
const nullableText = z.string().nullable();

/** What saveProvider may write to a provider's columns. */
const providerValues = WRITE_RULES.providers
  .extend({ displayName: nullableText, description: nullableText, enabled: z.boolean() })
  .partial();
/** What saveWorkspace may write to a workspace's columns. */
const workspaceValues = WRITE_RULES.workspaces.extend({ description: nullableText, enabled: z.boolean() }).partial();
/** What savePool may write to a pool's columns. The enums arrive as the stored values. */
const poolValues = WRITE_RULES.pools
  .extend({
    displayName: nullableText,
    description: nullableText,
    enabled: z.boolean(),
    strategy: z.enum(PoolStrategy),
    affinity: z.enum(PoolAffinity),
  })
  .partial();
/** A member as saveWorkspace takes it. */
const memberInput = WRITE_RULES.workspaceMembers.partial().extend({
  provider: z.string(),
  enabled: z.boolean().nullable().optional(),
});
/** A target as savePool takes it. */
const targetInput = WRITE_RULES.poolTargets.extend({ provider: z.string() });

/**
 * Runs a save in one transaction, and codes the broken constraint that rolled it back as the generated writes do.
 *
 * @typeParam T - What the save answers.
 * @param db - The database.
 * @param save - The writes.
 * @returns What the save answers, once it has committed.
 */
async function inTransaction<T>(db: DB, save: (tx: Transaction) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(save);
  } catch (error) {
    throw constraintError(error) ?? error;
  }
}

/**
 * Picks the columns a new row has to be given.
 *
 * @typeParam T - The row's columns.
 * @typeParam K - The ones it needs.
 * @param values - The columns as sent.
 * @param required - The ones it needs.
 * @param message - Why it is refused when one is missing.
 * @returns The columns, the needed ones present.
 * @throws BAD_USER_INPUT when one of them is missing.
 */
function withRequired<T extends object, K extends keyof T>(
  values: T,
  required: readonly K[],
  message: string,
): T & Required<Pick<T, K>> {
  if (required.some((key) => values[key] === undefined)) {
    throw badInput(message);
  }
  return values as T & Required<Pick<T, K>>;
}

/**
 * Tells whether a change sets any column.
 *
 * @param change - The columns to set.
 * @returns true when at least one is defined.
 */
function setsAnything(change: object): boolean {
  return Object.values(change).some((value) => value !== undefined);
}

/** saveProvider's arguments. */
interface SaveProviderArgs {
  name?: string | null;
  values: Record<string, unknown>;
  apiKey?: string | null;
}

/** saveWorkspace's arguments. */
interface SaveWorkspaceArgs {
  slug?: string | null;
  values: Record<string, unknown>;
  members?: Record<string, unknown>[] | null;
  pools?: string[] | null;
}

/** savePool's arguments. */
interface SavePoolArgs {
  name?: string | null;
  values: Record<string, unknown>;
  targets?: Record<string, unknown>[] | null;
}

/**
 * Adds saveProvider, saveWorkspace and savePool to the schema.
 *
 * @param schema - The schema with the router's own fields, whose types and inputs the saves use.
 * @returns The extended schema.
 */
export function applySaveFields(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, SAVES_SDL);
  const mutation = objectType(extended, 'Mutation').getFields();

  field(mutation, 'saveProvider').resolve = async (_root, args: SaveProviderArgs, { db }: Context) => {
    const values = parseOrThrow(providerValues, args.values, 'Provider');
    // Left out keeps the key; null or empty removes it.
    const apiKey = args.apiKey === undefined ? {} : { apiKey: args.apiKey === '' ? null : args.apiKey };
    return inTransaction(db, async (tx) => {
      if (args.name === undefined || args.name === null) {
        const row = withRequired(values, ['name', 'baseUrl'], 'A new provider needs a name and a base URL.');
        const [created] = await tx
          .insert(providers)
          .values({ ...row, ...apiKey })
          .returning();
        return found(created, 'Provider');
      }
      const change = { ...values, ...apiKey };
      if (setsAnything(change) === false) {
        return found(await tx.query.providers.findFirst({ where: { name: args.name } }), 'Provider');
      }
      const [updated] = await tx.update(providers).set(change).where(eq(providers.name, args.name)).returning();
      return found(updated, 'Provider');
    });
  };

  field(mutation, 'saveWorkspace').resolve = async (_root, args: SaveWorkspaceArgs, { db }: Context) => {
    const values = parseOrThrow(workspaceValues, args.values, 'Workspace');
    const members = args.members?.map((member) => parseOrThrow(memberInput, member, 'Member'));
    return inTransaction(db, async (tx) => {
      let workspace: typeof workspaces.$inferSelect | undefined;
      if (args.slug === undefined || args.slug === null) {
        const row = withRequired(values, ['name', 'slug'], 'A new workspace needs a name and a slug.');
        [workspace] = await tx.insert(workspaces).values(row).returning();
      } else if (setsAnything(values)) {
        [workspace] = await tx.update(workspaces).set(values).where(eq(workspaces.slug, args.slug)).returning();
      } else {
        workspace = await tx.query.workspaces.findFirst({ where: { slug: args.slug } });
      }
      const saved = found(workspace, 'Workspace');
      if (members !== undefined) {
        const providerIds = await providerIdsByName(
          tx,
          members.map((member) => member.provider),
        );
        const links = members.map(({ enabled, models }, index) => ({
          providerId: providerIds[index] as string,
          enabled: enabled ?? true,
          models: models ?? null,
        }));
        await replaceWorkspaceMembers(tx, saved.id, links);
      }
      if (args.pools !== undefined && args.pools !== null) {
        await replaceWorkspacePools(tx, saved.id, await poolIdsByName(tx, args.pools));
      }
      return saved;
    });
  };

  field(mutation, 'savePool').resolve = async (_root, args: SavePoolArgs, { db }: Context) => {
    const values = parseOrThrow(poolValues, args.values, 'Pool');
    const targets = args.targets?.map((target) => parseOrThrow(targetInput, target, 'Target'));
    return inTransaction(db, async (tx) => {
      let pool: typeof pools.$inferSelect | undefined;
      if (args.name === undefined || args.name === null) {
        [pool] = await tx
          .insert(pools)
          .values(withRequired(values, ['name'], 'A new pool needs a name.'))
          .returning();
      } else if (setsAnything(values)) {
        [pool] = await tx.update(pools).set(values).where(eq(pools.name, args.name)).returning();
      } else {
        pool = await tx.query.pools.findFirst({ where: { name: args.name } });
      }
      const saved = found(pool, 'Pool');
      if (targets !== undefined) {
        const providerIds = await providerIdsByName(
          tx,
          targets.map((target) => target.provider),
        );
        const links = targets.map(({ model }, index) => ({ providerId: providerIds[index] as string, model }));
        await replacePoolTargets(tx, saved.id, links);
      }
      return saved;
    });
  };

  return extended;
}
