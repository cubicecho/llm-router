import { badInput, conflict } from '@cubicecho/server-kit/graphql';
import { defaultErrorMapper } from '@vantreeseba/drizzle-graphql';
import type { GraphQLError } from 'graphql';

/** Postgres's code for a unique violation. */
const PG_UNIQUE_VIOLATION = '23505';
/** Postgres's code for a foreign key violation. */
const PG_FOREIGN_KEY_VIOLATION = '23503';

/** What a caller is told when a write breaks a unique index, by the index's name. */
const UNIQUE_MESSAGES: Readonly<Record<string, string>> = {
  uq_providers_name: 'A provider with that name already exists.',
  uq_workspaces_slug: 'A workspace with that slug already exists.',
  uq_pools_name: 'A pool with that name already exists.',
  uq_workspace_members_workspace_id_provider_id: 'That provider is already a member of the workspace.',
};

/** What a caller is told when a write points at a row that is not there. */
const FOREIGN_KEY_MESSAGE = 'It names a provider, pool or workspace that does not exist.';

/** The parts of a driver error this reads. */
interface PgErrorFields {
  code?: unknown;
  /** The broken constraint's name, as PGlite names the field. */
  constraint?: unknown;
  /** The same, as postgres-js names it. */
  constraint_name?: unknown;
}

/**
 * Finds the Postgres error under whatever wrapped it.
 *
 * @param error - What a query threw. Drizzle puts the driver's error on `cause`, and GraphQL on `originalError`.
 * @returns The driver error's fields, or null when there is none.
 */
function pgErrorOf(error: unknown): PgErrorFields | null {
  let current: unknown = error;
  while (typeof current === 'object' && current !== null) {
    if ('constraint_name' in current || 'constraint' in current) {
      return current;
    }
    current = 'cause' in current ? current.cause : 'originalError' in current ? current.originalError : null;
  }
  return null;
}

/**
 * Codes a broken constraint a person can fix.
 *
 * @param error - What a query threw.
 * @returns CONFLICT for a taken name or slug, BAD_USER_INPUT for a link to nothing, or null for anything else.
 */
export function constraintError(error: unknown): GraphQLError | null {
  const pgError = pgErrorOf(error);
  const name = pgError?.constraint_name ?? pgError?.constraint;
  const uniqueMessage = UNIQUE_MESSAGES[typeof name === 'string' ? name : ''];
  if (pgError?.code === PG_UNIQUE_VIOLATION && uniqueMessage !== undefined) {
    return conflict(uniqueMessage);
  }
  if (pgError?.code === PG_FOREIGN_KEY_VIOLATION) {
    return badInput(FOREIGN_KEY_MESSAGE);
  }
  return null;
}

/**
 * The generated resolvers' error mapper: a broken constraint a person can fix is coded, the rest is masked as before.
 *
 * @param error - What a generated resolver threw.
 * @returns CONFLICT for a taken name or slug, BAD_USER_INPUT for a link to nothing, or drizzle-graphql's own error.
 */
export function mapDatabaseError(error: unknown): unknown {
  return constraintError(error) ?? defaultErrorMapper(error);
}
