import { and, asc, eq, gt, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { eventCategories, events } from "@/db/schema";
import type { EventQuery } from "@/lib/validation";

/** `%`, `_` and `\` are wildcards in LIKE; a user typing them means them literally. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Listed, and not started yet. */
export const upcoming = (now: Date) => and(eq(events.isListed, true), gt(events.startsAt, now));

function listingFilter(query: EventQuery, now: Date): SQL | undefined {
  const pattern = `%${escapeLike(query.search)}%`;
  return and(
    upcoming(now),
    query.categoryId === null ? undefined : eq(events.categoryId, query.categoryId),
    query.search
      ? or(ilike(events.title, pattern), ilike(events.host, pattern), ilike(events.venue, pattern))
      : undefined
  );
}

const listingFields = {
  id: events.id,
  title: events.title,
  host: events.host,
  venue: events.venue,
  description: events.description,
  startsAt: events.startsAt,
  capacity: events.capacity,
  seatsFree: events.seatsFree,
  categoryId: events.categoryId,
  categoryName: eventCategories.name,
};

/**
 * One page of upcoming events, soonest first, and the count that sizes the
 * pager. Built here and run elsewhere so that scripts/benchmark-search.ts
 * measures exactly the statements the site sends.
 */
export function listingQueries(query: EventQuery, now: Date) {
  const where = listingFilter(query, now);
  return {
    page: db
      .select(listingFields)
      .from(events)
      .leftJoin(eventCategories, eq(events.categoryId, eventCategories.id))
      .where(where)
      .orderBy(asc(events.startsAt), asc(events.id))
      .limit(query.limit)
      .offset((query.page - 1) * query.limit),
    count: db.select({ count: sql<number>`count(*)::int` }).from(events).where(where),
  };
}

export type EventSummary = Awaited<ReturnType<typeof listingQueries>["page"]>[number];

export async function searchEvents(query: EventQuery, now: Date = new Date()) {
  const { page, count } = listingQueries(query, now);
  const [rows, [{ count: total }]] = await Promise.all([page, count]);
  return {
    events: rows,
    total,
    page: query.page,
    limit: query.limit,
    totalPages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

/** One listed event, past or upcoming. */
export async function findEvent(eventId: number): Promise<EventSummary | null> {
  const [event] = await db
    .select(listingFields)
    .from(events)
    .leftJoin(eventCategories, eq(events.categoryId, eventCategories.id))
    .where(and(eq(events.id, eventId), eq(events.isListed, true)))
    .limit(1);
  return event ?? null;
}

export async function allCategories() {
  return db
    .select({ id: eventCategories.id, name: eventCategories.name })
    .from(eventCategories)
    .orderBy(asc(eventCategories.name));
}

/** The next events with the fewest seats left, for the home page. */
export async function nearlySoldOut(limit: number, now: Date = new Date()) {
  return db
    .select(listingFields)
    .from(events)
    .leftJoin(eventCategories, eq(events.categoryId, eventCategories.id))
    .where(and(upcoming(now), gt(events.seatsFree, 0), sql`${events.seatsFree} * 5 <= ${events.capacity}`))
    .orderBy(asc(events.startsAt), asc(events.id))
    .limit(limit);
}
