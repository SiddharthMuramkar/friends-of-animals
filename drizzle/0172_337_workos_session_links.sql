ALTER TABLE "session" ADD COLUMN "workos_session_id" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "workos_user_id" text;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_workos_session_id_unique" UNIQUE("workos_session_id");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_workos_user_id_unique" UNIQUE("workos_user_id");