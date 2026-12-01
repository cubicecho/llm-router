CREATE TABLE "pool_targets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"pool_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pools" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"display_name" text,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"strategy" text DEFAULT 'least-busy' NOT NULL,
	"affinity" text DEFAULT 'sticky' NOT NULL,
	"max_load_factor" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_pools_strategy" CHECK ("strategy" in ('round-robin', 'least-busy', 'random')),
	CONSTRAINT "ck_pools_affinity" CHECK ("affinity" in ('none', 'sticky')),
	CONSTRAINT "ck_pools_max_load_factor" CHECK ("max_load_factor" >= 1)
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"display_name" text,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"base_url" text NOT NULL,
	"api_key" text,
	"headers" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"day" date,
	"workspace_id" uuid,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"requests" integer DEFAULT 1 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"workspace_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"models" text[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_pools" (
	"workspace_id" uuid,
	"pool_id" uuid,
	CONSTRAINT "workspace_pools_pkey" PRIMARY KEY("workspace_id","pool_id")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_pool_targets_pool_id_position" ON "pool_targets" ("pool_id","position");--> statement-breakpoint
CREATE INDEX "idx_pool_targets_provider_id" ON "pool_targets" ("provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pools_name" ON "pools" ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_providers_name" ON "providers" ("name");--> statement-breakpoint
CREATE INDEX "idx_usage_provider_id_day" ON "usage" ("provider_id","day");--> statement-breakpoint
CREATE INDEX "idx_usage_workspace_id_day" ON "usage" ("workspace_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workspace_members_workspace_id_provider_id" ON "workspace_members" ("workspace_id","provider_id");--> statement-breakpoint
CREATE INDEX "idx_workspace_members_provider_id" ON "workspace_members" ("provider_id");--> statement-breakpoint
CREATE INDEX "idx_workspace_pools_pool_id" ON "workspace_pools" ("pool_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workspaces_slug" ON "workspaces" ("slug");--> statement-breakpoint
ALTER TABLE "pool_targets" ADD CONSTRAINT "pool_targets_pool_id_pools_id_fkey" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pool_targets" ADD CONSTRAINT "pool_targets_provider_id_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_provider_id_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_provider_id_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_pools" ADD CONSTRAINT "workspace_pools_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_pools" ADD CONSTRAINT "workspace_pools_pool_id_pools_id_fkey" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE CASCADE;