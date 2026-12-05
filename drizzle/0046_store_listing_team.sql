ALTER TABLE "store_listings" ADD COLUMN IF NOT EXISTS "team" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "store_listings_team_idx" ON "store_listings" USING gin ("team" jsonb_path_ops);
