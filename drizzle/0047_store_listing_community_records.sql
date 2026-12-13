ALTER TABLE "store_listings" ADD COLUMN IF NOT EXISTS "community_at_uri" text;
--> statement-breakpoint
ALTER TABLE "store_listings" ADD COLUMN IF NOT EXISTS "source_updated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "store_listings" ADD COLUMN IF NOT EXISTS "community_removed_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "store_listings_community_at_uri_idx" ON "store_listings" USING btree ("community_at_uri");
