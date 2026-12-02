import type { DB } from '../db/client.ts';
import type { PoolBalancer } from '../gateway/balancer.ts';
import type { ModelCatalog } from '../gateway/models.ts';

/** Everything the REST routes are built over; each route module takes the whole set. */
export interface ApiDeps {
  db: DB;
  /** Lists each provider's models. */
  catalog: ModelCatalog;
  /** Counts the requests in flight to each pool target. */
  balancer: PoolBalancer;
}
