import { asc, count, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, tickets, waitlistEntries } from "@/db/schema";
import { upcoming } from "@/lib/events";

/** The staff page's figures. All of them cover listed events that have not started. */
export async function boxOffice(now: Date = new Date()) {
  const waiting = count();
  const [[seats], [ticketCount], [queue], longestQueues] = await Promise.all([
    db
      .select({
        events: sql<number>`count(*)::int`,
        soldOut: sql<number>`count(*) filter (where ${events.seatsFree} = 0)::int`,
        seats: sql<number>`coalesce(sum(${events.capacity}), 0)::int`,
        seatsFree: sql<number>`coalesce(sum(${events.seatsFree}), 0)::int`,
      })
      .from(events)
      .where(upcoming(now)),
    db
      .select({ tickets: sql<number>`count(*) filter (where ${tickets.status} = 'active')::int` })
      .from(tickets)
      .innerJoin(events, eq(tickets.eventId, events.id))
      .where(upcoming(now)),
    db
      .select({
        waiting: sql<number>`count(*) filter (where ${waitlistEntries.status} = 'waiting')::int`,
        held: sql<number>`count(*) filter (where ${waitlistEntries.status} = 'held')::int`,
      })
      .from(waitlistEntries)
      .innerJoin(events, eq(waitlistEntries.eventId, events.id))
      .where(upcoming(now)),
    db
      .select({
        id: events.id,
        title: events.title,
        startsAt: events.startsAt,
        capacity: events.capacity,
        waiting,
      })
      .from(waitlistEntries)
      .innerJoin(events, eq(waitlistEntries.eventId, events.id))
      .where(sql`${upcoming(now)} and ${waitlistEntries.status} = 'waiting'`)
      .groupBy(events.id)
      .orderBy(desc(waiting), asc(events.startsAt))
      .limit(10),
  ]);
  return { totals: { ...seats, ...ticketCount, ...queue }, longestQueues };
}
