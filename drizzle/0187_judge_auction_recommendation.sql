ALTER TABLE "score_sheet" ADD COLUMN "recommend_for_auction" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "score_sheet" ADD COLUMN "recommend_for_auction_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "round_result" ADD COLUMN "auction_recommendations" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "score_sheet" ADD CONSTRAINT "score_sheet_recommend_version" CHECK ("score_sheet"."recommend_for_auction_version" BETWEEN 0 AND "score_sheet"."version");--> statement-breakpoint
ALTER TABLE "round_result" ADD CONSTRAINT "round_result_auction_recommendations" CHECK ("round_result"."auction_recommendations" >= 0 AND "round_result"."auction_recommendations" <= "round_result"."sheets_counted");