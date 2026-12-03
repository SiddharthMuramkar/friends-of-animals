CREATE TABLE "legal_review" (
	"id" uuid PRIMARY KEY NOT NULL,
	"page" text NOT NULL,
	"version_ref" text NOT NULL,
	"reference" text NOT NULL,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone NOT NULL,
	"withdrawn_by_user_id" uuid,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "legal_review_page_known" CHECK ("legal_review"."page" IN ('privacy', 'terms', 'safeguarding', 'childProtection', 'refunds')),
	CONSTRAINT "legal_review_reference_length" CHECK (char_length("legal_review"."reference") BETWEEN 1 AND 300)
);
--> statement-breakpoint
ALTER TABLE "legal_review" ADD CONSTRAINT "legal_review_approved_by_user_id_user_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_review" ADD CONSTRAINT "legal_review_withdrawn_by_user_id_user_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "legal_review_one_in_force" ON "legal_review" USING btree ("page","version_ref") WHERE "legal_review"."withdrawn_at" IS NULL;