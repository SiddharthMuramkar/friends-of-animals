CREATE TABLE "guardian_withdrawal_code" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"contact_hash" text NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_attempts" integer DEFAULT 0 NOT NULL,
	"session_token_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "guardian_withdrawal_code_attempts" CHECK ("guardian_withdrawal_code"."code_attempts" BETWEEN 0 AND 5)
);
--> statement-breakpoint
ALTER TABLE "participant_profile" ADD COLUMN "guardian_email_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_withdrawal_code_session_unique" ON "guardian_withdrawal_code" USING btree ("session_token_hash");--> statement-breakpoint
CREATE INDEX "guardian_withdrawal_code_expires_at_idx" ON "guardian_withdrawal_code" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "participant_profile_guardian_email_hash_idx" ON "participant_profile" USING btree ("guardian_email_hash") WHERE "participant_profile"."guardian_email_hash" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "participant_profile" ADD CONSTRAINT "participant_profile_guardian_email_hash" CHECK ("participant_profile"."guardian_email_hash" IS NULL OR "participant_profile"."guardian_email_ciphertext" IS NOT NULL);