-- Custom SQL migration file, put your code below! --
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
