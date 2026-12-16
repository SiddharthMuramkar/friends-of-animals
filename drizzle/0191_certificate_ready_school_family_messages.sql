-- Custom SQL migration file, put your code below! --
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
