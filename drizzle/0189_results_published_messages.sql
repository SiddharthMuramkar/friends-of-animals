-- Custom SQL migration file, put your code below! --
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
