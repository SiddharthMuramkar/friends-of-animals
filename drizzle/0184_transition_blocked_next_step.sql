-- Custom SQL migration file, put your code below! --
-- #550 (school-round-12): replace the hardcoded rubrics instruction in the
-- competition.transition_blocked email template with {{transition.nextStep}}
-- so unfinished school rounds direct managers to the school-rounds screen.
-- Adds the variable to both channels; only unedited shipped email wording is
-- updated.
UPDATE "message_template"
   SET "variables" = "variables" || '["transition.nextStep"]'::jsonb
 WHERE "key" = 'competition.transition_blocked'
   AND "channel" IN ('email', 'in_app')
   AND NOT ("variables" ? 'transition.nextStep');
--> statement-breakpoint
UPDATE "message_template"
   SET "body" = replace(
         "body",
         'Sign in and open the competition''s rubrics to fix this.',
         '{{transition.nextStep}}'
       ),
       "version" = "version" + 1,
       "updated_at" = now()
 WHERE "key" = 'competition.transition_blocked'
   AND "channel" = 'email'
   AND "updated_by_user_id" IS NULL
   AND strpos("body", 'Sign in and open the competition''s rubrics to fix this.') > 0;
