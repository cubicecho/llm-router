import type { DB } from '../db/client.ts';
import type { PoolBalancer } from '../gateway/balancer.ts';
import type { ModelCatalog } from '../gateway/models.ts';

/** What every GraphQL resolver is handed. */
export interface Context {
  db: DB;
  /** Lists each provider's models. */
  catalog: ModelCatalog;
  /** Counts the requests in flight to each pool target. */
  balancer: PoolBalancer;
  /** When the server started, for its uptime. */
  startedAt: Date;
}
