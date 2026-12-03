CREATE TABLE "workos_retention_control" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"key_proof" text NOT NULL,
	"cursor" text,
	CONSTRAINT "workos_retention_control_singleton" CHECK ("workos_retention_control"."singleton")
);
--> statement-breakpoint
CREATE TABLE "workos_retention_guard" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"auth_until" timestamp with time zone NOT NULL,
	"provider_user_id" text,
	"claim_token" uuid,
	"claim_until" timestamp with time zone,
	"delete_started" boolean DEFAULT false NOT NULL,
	CONSTRAINT "workos_retention_guard_provider_user_id_unique" UNIQUE("provider_user_id"),
	CONSTRAINT "workos_retention_guard_coherent_claim" CHECK (
      ("workos_retention_guard"."provider_user_id" is null and "workos_retention_guard"."claim_token" is null and "workos_retention_guard"."claim_until" is null and not "workos_retention_guard"."delete_started") or
      ("workos_retention_guard"."provider_user_id" is not null and "workos_retention_guard"."claim_token" is not null and "workos_retention_guard"."claim_until" is not null)
    )
);
--> statement-breakpoint
CREATE INDEX "workos_retention_guard_claim_due_idx" ON "workos_retention_guard" USING btree ("claim_until") WHERE "workos_retention_guard"."provider_user_id" is not null;--> statement-breakpoint
CREATE INDEX "workos_retention_guard_auth_expiry_idx" ON "workos_retention_guard" USING btree ("auth_until") WHERE "workos_retention_guard"."provider_user_id" is null;