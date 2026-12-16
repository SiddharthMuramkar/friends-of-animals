ALTER TYPE "public"."message_suppression_reason" ADD VALUE 'email_disabled' BEFORE 'sms_unregistered';--> statement-breakpoint
ALTER TYPE "public"."certificate_type" ADD VALUE 'special_mention' BEFORE 'volunteer_service';--> statement-breakpoint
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
CREATE TABLE "clamav_snapshot" (
	"region" text PRIMARY KEY NOT NULL,
	"snapshot_id" text NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "competition" ADD COLUMN "eligibility" text;--> statement-breakpoint
ALTER TABLE "certificate_ready_family_notice" ADD CONSTRAINT "certificate_ready_family_notice_release_id_result_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."result_release"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_ready_family_notice" ADD CONSTRAINT "certificate_ready_family_notice_registration_id_registration_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registration"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_ready_school_notice" ADD CONSTRAINT "certificate_ready_school_notice_release_id_result_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."result_release"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_ready_school_notice" ADD CONSTRAINT "certificate_ready_school_notice_institution_registration_id_institution_registration_id_fk" FOREIGN KEY ("institution_registration_id") REFERENCES "public"."institution_registration"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- D9: include the entrant's FOA Participant ID in registration confirmation
-- messages for entrants who have one (individual adults and guardian-registered
-- minors). Only unedited shipped wording is updated; the new variable is added
-- to the template's allowed variables list.
UPDATE "message_template"
   SET "variables" = "variables" || '["participant.code"]'::jsonb
 WHERE "key" IN ('registration.confirmed_self', 'registration.confirmed_guardian')
   AND NOT ("variables" ? 'participant.code');
--> statement-breakpoint
UPDATE "message_template"
   SET "body" = replace(
         "body",
         'Your registration number is {{registration.number}}.',
         'Your registration number is {{registration.number}}, and your FOA Participant ID is {{participant.code}}.'
       ),
       "version" = "version" + 1,
       "updated_at" = now()
 WHERE "key" = 'registration.confirmed_self'
   AND "channel" IN ('email', 'in_app')
   AND "updated_by_user_id" IS NULL
   AND strpos("body", 'Your registration number is {{registration.number}}.') > 0;
--> statement-breakpoint
UPDATE "message_template"
   SET "body" = replace(
         "body",
         'The registration number is {{registration.number}}.',
         'The registration number is {{registration.number}}, and the FOA Participant ID is {{participant.code}}.'
       ),
       "version" = "version" + 1,
       "updated_at" = now()
 WHERE "key" = 'registration.confirmed_guardian'
   AND "channel" IN ('email', 'in_app')
   AND "updated_by_user_id" IS NULL
   AND strpos("body", 'The registration number is {{registration.number}}.') > 0;
--> statement-breakpoint
-- D6: default templates and routes for entries advancing to a later FOA
-- judging round (`judging.entry_advanced` and `judging.school_entries_advanced`).
-- Email and in-app only; SMS waits for registered DLT templates.
INSERT INTO "message_template" ("key", "channel", "subject", "body", "variables", "updated_at") VALUES
  ('judging.entry_advanced_self', 'email', 'Your entry advanced to {{round.name}} — {{competition.name}}',
   E'Hello {{recipient.name}},\n\nGood news! Your entry {{entry.code}} for {{competition.name}} has moved up to {{round.name}}.\n\nWe will let you know when the next stage completes.\n\nFriends of Animals',
   '["recipient.name", "competition.name", "round.name", "entry.code"]', now()),
  ('judging.entry_advanced_self', 'in_app', 'Your entry advanced to {{round.name}}',
   E'Entry {{entry.code}} for {{competition.name}} has moved up to {{round.name}}.',
   '["competition.name", "round.name", "entry.code"]', now()),
  ('judging.entry_advanced_guardian', 'email', '{{participant.name}}''s entry advanced to {{round.name}} — {{competition.name}}',
   E'Hello {{recipient.name}},\n\nGood news! {{participant.name}}''s entry {{entry.code}} for {{competition.name}} has moved up to {{round.name}}.\n\nWe will let you know when the next stage completes.\n\nFriends of Animals',
   '["recipient.name", "participant.name", "competition.name", "round.name", "entry.code"]', now()),
  ('judging.entry_advanced_guardian', 'in_app', '{{participant.name}}''s entry advanced to {{round.name}}',
   E'Entry {{entry.code}} for {{competition.name}} has moved up to {{round.name}}.',
   '["participant.name", "competition.name", "round.name", "entry.code"]', now()),
  ('judging.entry_advanced_family', 'email', '{{participant.name}}''s entry advanced to {{round.name}} — {{competition.name}}',
   E'Hello {{recipient.name}},\n\nGood news! {{participant.name}}''s entry {{entry.code}} for {{competition.name}} has moved up to {{round.name}}.\n\nWe will let you know when the next stage completes.\n\nFriends of Animals',
   '["recipient.name", "participant.name", "competition.name", "round.name", "entry.code"]', now()),
  ('judging.entry_advanced_family', 'in_app', '{{participant.name}}''s entry advanced to {{round.name}}',
   E'Entry {{entry.code}} for {{competition.name}} has moved up to {{round.name}}.',
   '["participant.name", "competition.name", "round.name", "entry.code"]', now()),
  ('judging.school_entries_advanced', 'email', 'Entries from {{institution.name}} advanced to {{round.name}} — {{competition.name}}',
   E'Hello {{recipient.name}},\n\n{{entries.count}} entry(ies) from {{institution.name}} for {{competition.name}} have moved up to {{round.name}}.\n\nFriends of Animals',
   '["recipient.name", "institution.name", "competition.name", "round.name", "entries.count"]', now()),
  ('judging.school_entries_advanced', 'in_app', 'Entries advanced to {{round.name}}',
   E'{{entries.count}} entry(ies) from {{institution.name}} for {{competition.name}} moved up to {{round.name}}.',
   '["institution.name", "competition.name", "round.name", "entries.count"]', now())
ON CONFLICT ("key", "channel", "locale") DO NOTHING;
--> statement-breakpoint
INSERT INTO "message_route" ("event_type", "audience", "template_key", "channels", "required_by_law", "created_at") VALUES
  ('judging.entry_advanced', 'registration_owner', 'judging.entry_advanced_self', '{email,in_app}', false, now()),
  ('judging.entry_advanced', 'guardian_of_participant', 'judging.entry_advanced_guardian', '{email,in_app}', false, now()),
  ('judging.entry_advanced', 'family_contact', 'judging.entry_advanced_family', '{email}', false, now()),
  ('judging.school_entries_advanced', 'institution_coordinators', 'judging.school_entries_advanced', '{email,in_app}', false, now())
ON CONFLICT ("event_type", "audience", "template_key") DO NOTHING;
--> statement-breakpoint
-- D7: results-published notices for non-winning participants (adult self,
-- guardian/teen, and school family contact) and one notice per participating
-- school (coordinators and institution admins). Email and in-app only; SMS
-- waits for registered DLT templates.
INSERT INTO "message_template" ("key", "channel", "subject", "body", "variables", "updated_at") VALUES
  ('results.published_self', 'email', 'Results are out for {{competition.name}}',
   E'Hello {{recipient.name}},\n\nResults are out for {{competition.name}}. Thank you for taking part.\n\nView the published results at {{results.link}}.\n\nFriends of Animals',
   '["recipient.name", "competition.name", "results.link"]', now()),
  ('results.published_self', 'in_app', 'Results are out for {{competition.name}}',
   E'Results are out for {{competition.name}}. Thank you for taking part. View results: {{results.link}}',
   '["competition.name", "results.link"]', now()),
  ('results.published_guardian', 'email', 'Results are out for {{competition.name}}',
   E'Hello {{recipient.name}},\n\nResults are out for {{competition.name}}. Thank you to {{participant.name}} for taking part.\n\nView the published results at {{results.link}}.\n\nFriends of Animals',
   '["recipient.name", "participant.name", "competition.name", "results.link"]', now()),
  ('results.published_guardian', 'in_app', 'Results are out for {{competition.name}}',
   E'Results are out for {{competition.name}}. Thank you to {{participant.name}} for taking part. View results: {{results.link}}',
   '["participant.name", "competition.name", "results.link"]', now()),
  ('results.published_family', 'email', 'Results are out for {{competition.name}}',
   E'Hello {{recipient.name}},\n\nResults are out for {{competition.name}}. Thank you to {{participant.name}} for taking part.\n\nView the published results at {{results.link}}.\n\nFriends of Animals',
   '["recipient.name", "participant.name", "competition.name", "results.link"]', now()),
  ('results.published_family', 'in_app', 'Results are out for {{competition.name}}',
   E'Results are out for {{competition.name}}. Thank you to {{participant.name}} for taking part. View results: {{results.link}}',
   '["participant.name", "competition.name", "results.link"]', now()),
  ('results.published_institution', 'email', 'Results are out for {{competition.name}} — {{institution.name}}',
   E'Hello {{recipient.name}},\n\nResults are out for {{competition.name}}. Thank you to {{institution.name}} and your students for taking part.\n\nView the published results at {{results.link}}.\n\nFriends of Animals',
   '["recipient.name", "institution.name", "competition.name", "results.link"]', now()),
  ('results.published_institution', 'in_app', 'Results are out for {{competition.name}}',
   E'Results are out for {{competition.name}} for {{institution.name}}. View results: {{results.link}}',
   '["institution.name", "competition.name", "results.link"]', now())
ON CONFLICT ("key", "channel", "locale") DO NOTHING;
--> statement-breakpoint
INSERT INTO "message_route" ("event_type", "audience", "template_key", "channels", "required_by_law", "created_at") VALUES
  ('results.published_participant', 'registration_owner', 'results.published_self', '{email,in_app}', false, now()),
  ('results.published_participant', 'guardian_of_participant', 'results.published_guardian', '{email,in_app}', false, now()),
  ('results.published_participant', 'family_contact', 'results.published_family', '{email}', false, now()),
  ('results.published_institution', 'institution_coordinators', 'results.published_institution', '{email,in_app}', false, now())
ON CONFLICT ("event_type", "audience", "template_key") DO NOTHING;
--> statement-breakpoint
-- D8: certificate-ready notices for registered schools (coordinators and
-- institution admins) and school student families without accounts.
INSERT INTO "message_template" ("key", "channel", "subject", "body", "variables", "updated_at") VALUES
  ('certificates.school_ready', 'email', 'Student certificates are ready — {{competition.name}}',
   E'Hello {{recipient.name}},\n\nStudent certificates for {{institution.name}} in {{competition.name}} are ready.\n\nSign in and visit {{certificates.link}} to download individual PDFs or the school archive.\n\nFriends of Animals',
   '["recipient.name", "institution.name", "competition.name", "certificates.link"]', now()),
  ('certificates.school_ready', 'in_app', 'Student certificates are ready',
   E'Certificates for {{institution.name}} in {{competition.name}} are ready at {{certificates.link}}.',
   '["institution.name", "competition.name", "certificates.link"]', now()),
  ('certificates.family_ready', 'email', 'Certificate is ready — {{competition.name}}',
   E'Hello {{recipient.name}},\n\n{{participant.name}}''s certificate for {{competition.name}} (registered through {{institution.name}}) is ready.\n\nPlease contact {{institution.name}}''s coordinator to receive the certificate PDF.\n\nFriends of Animals',
   '["recipient.name", "participant.name", "competition.name", "institution.name"]', now()),
  ('certificates.family_ready', 'in_app', 'Certificate is ready',
   E'{{participant.name}}''s certificate for {{competition.name}} is ready through {{institution.name}}.',
   '["participant.name", "competition.name", "institution.name"]', now())
ON CONFLICT ("key", "channel", "locale") DO NOTHING;
--> statement-breakpoint
INSERT INTO "message_route" ("event_type", "audience", "template_key", "channels", "required_by_law", "created_at") VALUES
  ('certificates.school_ready', 'institution_coordinators', 'certificates.school_ready', '{email,in_app}', false, now()),
  ('certificates.family_ready', 'family_contact', 'certificates.family_ready', '{email}', false, now())
ON CONFLICT ("event_type", "audience", "template_key") DO NOTHING;
