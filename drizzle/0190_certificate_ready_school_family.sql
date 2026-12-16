CREATE TABLE "certificate_ready_family_notice" (
	"release_id" uuid NOT NULL,
	"registration_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "certificate_ready_family_notice_identity" UNIQUE("release_id","registration_id")
);
--> statement-breakpoint
CREATE TABLE "certificate_ready_school_notice" (
	"release_id" uuid NOT NULL,
	"institution_registration_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "certificate_ready_school_notice_identity" UNIQUE("release_id","institution_registration_id")
);
--> statement-breakpoint
ALTER TABLE "certificate_ready_family_notice" ADD CONSTRAINT "certificate_ready_family_notice_release_id_result_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."result_release"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_ready_family_notice" ADD CONSTRAINT "certificate_ready_family_notice_registration_id_registration_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registration"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_ready_school_notice" ADD CONSTRAINT "certificate_ready_school_notice_release_id_result_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."result_release"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_ready_school_notice" ADD CONSTRAINT "certificate_ready_school_notice_institution_registration_id_institution_registration_id_fk" FOREIGN KEY ("institution_registration_id") REFERENCES "public"."institution_registration"("id") ON DELETE no action ON UPDATE no action;