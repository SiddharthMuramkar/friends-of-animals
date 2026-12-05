ALTER TABLE "consent_event" ALTER COLUMN "document_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_event" ADD CONSTRAINT "consent_event_document_evidence" CHECK ("consent_event"."document_id" IS NOT NULL OR (
        "consent_event"."action" = 'withdrawn' AND "consent_event"."purpose" = 'participation'
        AND "consent_event"."subject_type" = 'participant_profile' AND "consent_event"."competition_id" IS NOT NULL
        AND "consent_event"."method"::text IN ('staff_recorded', 'email_code')
      ));
