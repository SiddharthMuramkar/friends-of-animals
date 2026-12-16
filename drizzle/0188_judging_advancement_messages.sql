-- Custom SQL migration file, put your code below! --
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
