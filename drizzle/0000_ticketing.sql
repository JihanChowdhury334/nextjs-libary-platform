CREATE TABLE "accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"role" varchar(20) DEFAULT 'attendee' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_email_unique" UNIQUE("email"),
	CONSTRAINT "accounts_role_valid" CHECK ("accounts"."role" in ('attendee', 'organizer', 'admin'))
);
--> statement-breakpoint
CREATE TABLE "event_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(100) NOT NULL,
	CONSTRAINT "event_categories_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar(255) NOT NULL,
	"host" varchar(255) NOT NULL,
	"venue" varchar(255) NOT NULL,
	"description" text,
	"starts_at" timestamp with time zone NOT NULL,
	"capacity" integer NOT NULL,
	"seats_free" integer NOT NULL,
	"category_id" integer,
	"organizer_id" integer,
	"is_listed" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_capacity_positive" CHECK ("events"."capacity" > 0),
	CONSTRAINT "events_seats_free_non_negative" CHECK ("events"."seats_free" >= 0),
	CONSTRAINT "events_seats_free_lte_capacity" CHECK ("events"."seats_free" <= "events"."capacity")
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"event_id" integer NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "tickets_status_valid" CHECK ("tickets"."status" in ('active', 'cancelled')),
	CONSTRAINT "tickets_cancelled_at_matches_status" CHECK (("tickets"."status" = 'cancelled') = ("tickets"."cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "waitlist_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"event_id" integer NOT NULL,
	"status" varchar(20) DEFAULT 'waiting' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hold_expires_at" timestamp with time zone,
	CONSTRAINT "waitlist_status_valid" CHECK ("waitlist_entries"."status" in ('waiting', 'held', 'claimed', 'expired', 'cancelled')),
	CONSTRAINT "waitlist_hold_has_deadline" CHECK ("waitlist_entries"."status" <> 'held' or "waitlist_entries"."hold_expires_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_category_id_event_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."event_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_organizer_id_accounts_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_listed_start_idx" ON "events" USING btree ("is_listed","starts_at","id");--> statement-breakpoint
CREATE INDEX "events_listed_category_start_idx" ON "events" USING btree ("is_listed","category_id","starts_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_one_active_per_account_event" ON "tickets" USING btree ("account_id","event_id") WHERE "tickets"."status" = 'active';--> statement-breakpoint
CREATE INDEX "tickets_account_idx" ON "tickets" USING btree ("account_id","claimed_at");--> statement-breakpoint
CREATE INDEX "tickets_event_status_idx" ON "tickets" USING btree ("event_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_one_open_per_account_event" ON "waitlist_entries" USING btree ("account_id","event_id") WHERE "waitlist_entries"."status" in ('waiting', 'held');--> statement-breakpoint
CREATE INDEX "waitlist_open_queue_idx" ON "waitlist_entries" USING btree ("event_id","status","id") WHERE "waitlist_entries"."status" in ('waiting', 'held');