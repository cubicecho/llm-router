import { defineRelations } from 'drizzle-orm';
import * as schema from './schema.ts';

/** How the tables join. */
export const relations = defineRelations(schema, (relate) => ({
  providers: {
    members: relate.many.workspaceMembers(),
    targets: relate.many.poolTargets(),
    usage: relate.many.usage(),
  },
  workspaces: {
    members: relate.many.workspaceMembers(),
    pools: relate.many.pools({
      from: relate.workspaces.id.through(relate.workspacePools.workspaceId),
      to: relate.pools.id.through(relate.workspacePools.poolId),
    }),
    usage: relate.many.usage(),
  },
  workspaceMembers: {
    workspace: relate.one.workspaces({
      from: relate.workspaceMembers.workspaceId,
      to: relate.workspaces.id,
      optional: false,
    }),
    provider: relate.one.providers({
      from: relate.workspaceMembers.providerId,
      to: relate.providers.id,
      optional: false,
    }),
  },
  pools: {
    targets: relate.many.poolTargets(),
    workspaces: relate.many.workspaces(),
    usage: relate.many.usage(),
  },
  poolTargets: {
    pool: relate.one.pools({ from: relate.poolTargets.poolId, to: relate.pools.id, optional: false }),
    provider: relate.one.providers({ from: relate.poolTargets.providerId, to: relate.providers.id, optional: false }),
  },
  workspacePools: {
    workspace: relate.one.workspaces({
      from: relate.workspacePools.workspaceId,
      to: relate.workspaces.id,
      optional: false,
    }),
    pool: relate.one.pools({ from: relate.workspacePools.poolId, to: relate.pools.id, optional: false }),
  },
  usage: {
    workspace: relate.one.workspaces({ from: relate.usage.workspaceId, to: relate.workspaces.id }),
    pool: relate.one.pools({ from: relate.usage.poolId, to: relate.pools.id }),
    provider: relate.one.providers({ from: relate.usage.providerId, to: relate.providers.id, optional: false }),
  },
}));
