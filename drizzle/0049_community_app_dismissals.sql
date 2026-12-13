CREATE TABLE IF NOT EXISTS "community_app_dismissals" (
	"at_uri" text PRIMARY KEY NOT NULL,
	"repo_did" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
