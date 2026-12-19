CREATE TYPE "public"."prize_fulfillment_status" AS ENUM('pending', 'dispatched', 'delivered', 'not_applicable');--> statement-breakpoint
ALTER TABLE "result_award" ADD COLUMN "prize_status" "prize_fulfillment_status" DEFAULT 'not_applicable' NOT NULL;--> statement-breakpoint
ALTER TABLE "result_award" ADD COLUMN "prize_tracking_reference" text;--> statement-breakpoint
ALTER TABLE "result_award" ADD COLUMN "prize_fulfillment_note" text;--> statement-breakpoint
ALTER TABLE "result_award" ADD COLUMN "prize_dispatched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "result_award" ADD COLUMN "prize_delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "result_award" ADD COLUMN "prize_updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "result_award" ADD CONSTRAINT "result_award_prize_updated_by_user_id_user_id_fk" FOREIGN KEY ("prize_updated_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "result_award_prize_updated_by_idx" ON "result_award" USING btree ("prize_updated_by_user_id");--> statement-breakpoint
ALTER TABLE "result_award" ADD CONSTRAINT "result_award_prize_times" CHECK (("result_award"."prize_status" = 'delivered' AND "result_award"."prize_dispatched_at" IS NOT NULL AND "result_award"."prize_delivered_at" IS NOT NULL AND "result_award"."prize_delivered_at" >= "result_award"."prize_dispatched_at") OR ("result_award"."prize_status" = 'dispatched' AND "result_award"."prize_dispatched_at" IS NOT NULL AND "result_award"."prize_delivered_at" IS NULL) OR ("result_award"."prize_status" IN ('pending', 'not_applicable') AND "result_award"."prize_dispatched_at" IS NULL AND "result_award"."prize_delivered_at" IS NULL));--> statement-breakpoint
ALTER TABLE "result_award" ADD CONSTRAINT "result_award_prize_text_bounds" CHECK (("result_award"."prize_tracking_reference" IS NULL OR char_length("result_award"."prize_tracking_reference") <= 200) AND ("result_award"."prize_fulfillment_note" IS NULL OR char_length("result_award"."prize_fulfillment_note") <= 500));--> statement-breakpoint
-- #557: keep the approved recognition snapshot immutable while allowing staff
-- (and staff-account erasure ON DELETE SET NULL) to update prize fulfillment
-- tracking fields after release.
CREATE OR REPLACE FUNCTION result_award_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status result_release_status;
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM entry WHERE id = OLD.entry_id) THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Release awards are immutable'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF ROW(
      NEW.release_id,
      NEW.entry_id,
      NEW.discipline,
      NEW.category_id,
      NEW.category_label,
      NEW.outcome,
      NEW.award_position,
      NEW.award_band,
      NEW.prize,
      NEW.suitable_for_auction
    ) IS DISTINCT FROM ROW(
      OLD.release_id,
      OLD.entry_id,
      OLD.discipline,
      OLD.category_id,
      OLD.category_label,
      OLD.outcome,
      OLD.award_position,
      OLD.award_band,
      OLD.prize,
      OLD.suitable_for_auction
    ) THEN
      RAISE EXCEPTION 'Release awards are immutable';
    END IF;
    RETURN NEW;
  END IF;
  SELECT status INTO parent_status FROM result_release WHERE id = NEW.release_id FOR UPDATE;
  IF parent_status <> 'pending_approval' THEN RAISE EXCEPTION 'Release awards are sealed'; END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
-- Backfill existing result_award rows: pending when a non-empty prize is set,
-- not_applicable otherwise (the column default).
UPDATE "result_award"
   SET "prize_status" = 'pending'
 WHERE "prize" IS NOT NULL
   AND btrim("prize") <> '';
