CREATE TABLE IF NOT EXISTS "store_listing_web_apps" (
	"store_listing_id" uuid PRIMARY KEY NOT NULL,
	"probed_url" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"manifest_url" text,
	"manifest_id" text,
	"probed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_listing_web_apps_store_listing_id_store_listings_id_fk" FOREIGN KEY ("store_listing_id") REFERENCES "public"."store_listings"("id") ON DELETE cascade ON UPDATE no action
);
