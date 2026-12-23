import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// Every time is an instant. src/lib/time.ts turns it into local time for display.
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const accounts = pgTable(
  "accounts",
  {
    id: serial("id").primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    email: varchar("email", { length: 255 }).notNull().unique(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    role: varchar("role", { length: 20 }).notNull().default("attendee"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [check("accounts_role_valid", sql`${t.role} in ('attendee', 'organizer', 'admin')`)]
);

export const eventCategories = pgTable("event_categories", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull().unique(),
});

export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    title: varchar("title", { length: 255 }).notNull(),
    host: varchar("host", { length: 255 }).notNull(),
    venue: varchar("venue", { length: 255 }).notNull(),
    description: text("description"),
    startsAt: instant("starts_at").notNull(),
    capacity: integer("capacity").notNull(),
    // Seats nobody has a claim on. A seat with a ticket or on hold is not free.
    seatsFree: integer("seats_free").notNull(),
    categoryId: integer("category_id").references(() => eventCategories.id),
    // Who added it. Null for sample events.
    organizerId: integer("organizer_id").references(() => accounts.id),
    isListed: boolean("is_listed").notNull().default(true),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    // The claim path relies on these: a conditional UPDATE is the first line of
    // defence, these are the last.
    check("events_capacity_positive", sql`${t.capacity} > 0`),
    check("events_seats_free_non_negative", sql`${t.seatsFree} >= 0`),
    check("events_seats_free_lte_capacity", sql`${t.seatsFree} <= ${t.capacity}`),
    // The listing shows upcoming events, soonest first. Ending both indexes with
    // that order lets Postgres walk one and stop at LIMIT instead of sorting.
    index("events_listed_start_idx").on(t.isListed, t.startsAt, t.id),
    index("events_listed_category_start_idx").on(t.isListed, t.categoryId, t.startsAt, t.id),
  ]
);

export const tickets = pgTable(
  "tickets",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .references(() => accounts.id)
      .notNull(),
    eventId: integer("event_id")
      .references(() => events.id)
      .notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    claimedAt: instant("claimed_at").notNull().defaultNow(),
    cancelledAt: instant("cancelled_at"),
  },
  (t) => [
    check("tickets_status_valid", sql`${t.status} in ('active', 'cancelled')`),
    check(
      "tickets_cancelled_at_matches_status",
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`
    ),
    // One active ticket per person and event. The database, not the application,
    // rejects a second concurrent claim. Cancelled rows are left out, so the
    // same person can claim again later.
    uniqueIndex("tickets_one_active_per_account_event")
      .on(t.accountId, t.eventId)
      .where(sql`${t.status} = 'active'`),
    index("tickets_account_idx").on(t.accountId, t.claimedAt),
    index("tickets_event_status_idx").on(t.eventId, t.status),
  ]
);

// One row per place in a queue. src/lib/waitlist.ts moves it along:
//
//   waiting --> held --> claimed     (the person took the seat)
//      |         |-----> expired     (the hold ran out, the next in line gets it)
//      '---------'-----> cancelled
export const waitlistEntries = pgTable(
  "waitlist_entries",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .references(() => accounts.id)
      .notNull(),
    eventId: integer("event_id")
      .references(() => events.id)
      .notNull(),
    status: varchar("status", { length: 20 }).notNull().default("waiting"),
    joinedAt: instant("joined_at").notNull().defaultNow(),
    holdExpiresAt: instant("hold_expires_at"),
  },
  (t) => [
    check(
      "waitlist_status_valid",
      sql`${t.status} in ('waiting', 'held', 'claimed', 'expired', 'cancelled')`
    ),
    // A held seat must have a deadline, or it could stay empty for good.
    check(
      "waitlist_hold_has_deadline",
      sql`${t.status} <> 'held' or ${t.holdExpiresAt} is not null`
    ),
    uniqueIndex("waitlist_one_open_per_account_event")
      .on(t.accountId, t.eventId)
      .where(sql`${t.status} in ('waiting', 'held')`),
    // Finds the head of an event's queue without reading closed rows.
    index("waitlist_open_queue_idx")
      .on(t.eventId, t.status, t.id)
      .where(sql`${t.status} in ('waiting', 'held')`),
  ]
);
