ALTER TABLE "usage" ADD COLUMN "pool_id" uuid;--> statement-breakpoint
CREATE INDEX "idx_usage_pool_id_day" ON "usage" ("pool_id","day");--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_pool_id_pools_id_fkey" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE SET NULL;