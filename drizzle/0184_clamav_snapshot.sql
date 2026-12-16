CREATE TABLE "clamav_snapshot" (
	"region" text PRIMARY KEY NOT NULL,
	"snapshot_id" text NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
