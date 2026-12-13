ALTER TABLE "store_listing_reviews" ADD COLUMN IF NOT EXISTS "hidden_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "store_listing_reviews" ADD COLUMN IF NOT EXISTS "hidden_by_did" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "content_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" text NOT NULL,
	"store_listing_id" uuid NOT NULL REFERENCES "store_listings"("id") ON DELETE cascade,
	"review_id" uuid REFERENCES "store_listing_reviews"("id") ON DELETE cascade,
	"reporter_did" text NOT NULL,
	"reason" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_did" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_status_created_idx" ON "content_reports" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_store_listing_id_idx" ON "content_reports" USING btree ("store_listing_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_review_id_idx" ON "content_reports" USING btree ("review_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "content_reports_open_listing_uidx" ON "content_reports" USING btree ("store_listing_id","reporter_did") WHERE "content_reports"."status" = 'open' and "content_reports"."subject_type" = 'listing';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "content_reports_open_review_uidx" ON "content_reports" USING btree ("review_id","reporter_did") WHERE "content_reports"."status" = 'open' and "content_reports"."subject_type" = 'review';
