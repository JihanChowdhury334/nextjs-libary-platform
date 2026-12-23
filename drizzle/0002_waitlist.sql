-- Data repair, as in 0001: the constraints below need existing rows to satisfy
-- them. No released version of the app wrote to this table, so on a normal
-- database these touch nothing. A row in an unknown state is closed, never
-- treated as a live place in a queue.
UPDATE "reservations" SET "status" = 'cancelled' WHERE "status" NOT IN ('waiting', 'ready', 'fulfilled', 'cancelled', 'expired');--> statement-breakpoint
UPDATE "reservations" SET "reserved_at" = COALESCE("created_at", now()) WHERE "reserved_at" IS NULL;--> statement-breakpoint
ALTER TABLE "reservations" ALTER COLUMN "reserved_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ALTER COLUMN "status" SET DEFAULT 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_one_open_per_user_book" ON "reservations" USING btree ("user_id","book_id") WHERE "reservations"."status" in ('waiting', 'ready');--> statement-breakpoint
CREATE INDEX "reservations_open_queue_idx" ON "reservations" USING btree ("book_id","status","id") WHERE "reservations"."status" in ('waiting', 'ready');--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_status_valid" CHECK ("reservations"."status" in ('waiting', 'ready', 'fulfilled', 'cancelled', 'expired'));--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_ready_has_expiry" CHECK ("reservations"."status" <> 'ready' or "reservations"."expires_at" is not null);
