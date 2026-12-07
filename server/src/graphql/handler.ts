import { graphqlLogger, REQUEST_ID, useOperationLimits } from '@cubicecho/server-kit/graphql';
import { createYoga } from 'graphql-yoga';
import { createSchema } from './build-schema.ts';
import type { Context } from './context.ts';

/**
 * Builds the Yoga handler for /graphql.
 *
 * @param context - What every resolver is handed.
 * @returns The handler, callable as Express middleware.
 */
export function createGraphQLHandler(context: Context) {
  return createYoga<Record<string, unknown>, Context>({
    schema: createSchema(context.db),
    graphqlEndpoint: '/graphql',
    logging: graphqlLogger(),
    requestId: REQUEST_ID,
    plugins: [useOperationLimits()],
    context: () => context,
  });
}
