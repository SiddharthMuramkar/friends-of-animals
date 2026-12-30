CREATE TABLE "assistant_chat" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"turns_ciphertext" text NOT NULL,
	"status" text NOT NULL,
	"activity" text,
	"usage_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "assistant_chat_expires_after_update" CHECK ("assistant_chat"."expires_at" > "assistant_chat"."updated_at")
);
--> statement-breakpoint
CREATE TABLE "assistant_topic_day" (
	"day" date NOT NULL,
	"topic" text NOT NULL,
	"result" text NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "assistant_topic_day_day_topic_result_pk" PRIMARY KEY("day","topic","result"),
	CONSTRAINT "assistant_topic_day_count_positive" CHECK ("assistant_topic_day"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "assistant_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"status" text NOT NULL,
	"outcome" text,
	"reserved_micro_usd" integer NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"reasoning_tokens" integer DEFAULT 0 NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"web_searches" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"reserved_until" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "assistant_usage_settled_complete" CHECK (("assistant_usage"."status" = 'settled') = ("assistant_usage"."settled_at" IS NOT NULL) AND ("assistant_usage"."status" = 'settled') = ("assistant_usage"."outcome" IS NOT NULL)),
	CONSTRAINT "assistant_usage_amounts_not_negative" CHECK ("assistant_usage"."reserved_micro_usd" >= 0 AND "assistant_usage"."cost_micro_usd" >= 0 AND "assistant_usage"."input_tokens" >= 0 AND "assistant_usage"."cached_input_tokens" >= 0 AND "assistant_usage"."output_tokens" >= 0 AND "assistant_usage"."reasoning_tokens" >= 0 AND "assistant_usage"."steps" >= 0 AND "assistant_usage"."web_searches" >= 0),
	CONSTRAINT "assistant_usage_reserved_after_start" CHECK ("assistant_usage"."reserved_until" > "assistant_usage"."started_at")
);
--> statement-breakpoint
CREATE TABLE "account_suspension" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"reason_ciphertext" text NOT NULL,
	"suspended_at" timestamp with time zone NOT NULL,
	"suspended_by_user_id" uuid,
	"lifted_at" timestamp with time zone,
	"lifted_by_user_id" uuid,
	CONSTRAINT "account_suspension_lifted_after_start" CHECK ("account_suspension"."lifted_at" IS NULL OR "account_suspension"."lifted_at" >= "account_suspension"."suspended_at")
);
--> statement-breakpoint
ALTER TABLE "assistant_chat" ADD CONSTRAINT "assistant_chat_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_chat" ADD CONSTRAINT "assistant_chat_usage_id_assistant_usage_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."assistant_usage"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_suspension" ADD CONSTRAINT "account_suspension_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_suspension" ADD CONSTRAINT "account_suspension_suspended_by_user_id_user_id_fk" FOREIGN KEY ("suspended_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_suspension" ADD CONSTRAINT "account_suspension_lifted_by_user_id_user_id_fk" FOREIGN KEY ("lifted_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_chat_user_idx" ON "assistant_chat" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "assistant_chat_expires_at_idx" ON "assistant_chat" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "assistant_usage_started_at_idx" ON "assistant_usage" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "assistant_usage_user_started_at_idx" ON "assistant_usage" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_usage_one_running_idx" ON "assistant_usage" USING btree ("user_id") WHERE "assistant_usage"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "account_suspension_current_idx" ON "account_suspension" USING btree ("user_id") WHERE "account_suspension"."lifted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "account_suspension_suspended_by_idx" ON "account_suspension" USING btree ("suspended_by_user_id");--> statement-breakpoint
CREATE INDEX "account_suspension_lifted_by_idx" ON "account_suspension" USING btree ("lifted_by_user_id");