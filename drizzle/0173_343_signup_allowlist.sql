CREATE TABLE "signup_allowlist_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email_ciphertext" text NOT NULL,
	"email_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "signup_allowlist_entry_expiry_after_creation" CHECK ("signup_allowlist_entry"."expires_at" > "signup_allowlist_entry"."created_at")
);
--> statement-breakpoint
ALTER TABLE "setting" ADD COLUMN "sign_off_issue" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "signup_allowlist_entry_current_email_idx" ON "signup_allowlist_entry" USING btree ("email_hash") WHERE "signup_allowlist_entry"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "signup_allowlist_entry_expiry_idx" ON "signup_allowlist_entry" USING btree ("expires_at","id");--> statement-breakpoint
ALTER TABLE "setting" ADD CONSTRAINT "setting_sign_off_issue_positive" CHECK ("setting"."sign_off_issue" > 0);