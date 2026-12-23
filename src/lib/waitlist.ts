import { and, asc, count, desc, eq, gt, inArray, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, tickets, waitlistEntries } from "@/db/schema";
import { isUniqueViolation } from "@/lib/db-errors";

/** How long a freed seat is held for the next person in line. */
export const HOLD_HOURS = 48;

/** Name of the partial unique index that allows one open place per account and event. */
export const OPEN_ENTRY_INDEX = "waitlist_one_open_per_account_event";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type JoinFailure =
  | "event_not_found"
  | "event_started"
  | "seat_available"
  | "already_claimed"
  | "already_waiting";

export type JoinResult =
  | { ok: true; entryId: number; eventId: number; position: number }
  | { ok: false; reason: JoinFailure };

export type LeaveResult =
  | { ok: true; entryId: number; eventId: number }
  | { ok: false; reason: "not_found" | "already_closed" };

export type LockedEvent = { id: number; startsAt: Date; isListed: boolean };

/**
 * Locks one event for the rest of the transaction. Must be the first lock any
 * seat-moving transaction takes; that shared order is what rules out deadlocks.
 *
 * NO KEY UPDATE rather than UPDATE: it conflicts with itself, which is all that
 * is needed, but not with the key-share lock that a foreign key check takes.
 */
export async function lockEvent(tx: Tx, eventId: number): Promise<LockedEvent | null> {
  const [event] = await tx
    .select({ id: events.id, startsAt: events.startsAt, isListed: events.isListed })
    .from(events)
    .where(eq(events.id, eventId))
    .for("no key update");
  return event ?? null;
}

/** Whether tickets can still change hands. */
export const isOpen = (event: LockedEvent, now: Date) => event.isListed && event.startsAt > now;

/**
 * Finds a home for one seat that has just come free: the head of the queue if
 * anyone is waiting, otherwise general sale. Returns how many seats are free.
 * The caller must hold the event lock.
 */
export async function releaseSeat(tx: Tx, event: LockedEvent, now: Date): Promise<number> {
  // Once the event has started or is no longer listed, nobody could use a hold.
  const [next] = isOpen(event, now)
    ? await tx
        .select({ id: waitlistEntries.id })
        .from(waitlistEntries)
        .where(and(eq(waitlistEntries.eventId, event.id), eq(waitlistEntries.status, "waiting")))
        // Ids are handed out under the event lock, so id order is arrival order.
        .orderBy(asc(waitlistEntries.id))
        .limit(1)
    : [];

  if (next) {
    const fullHold = now.getTime() + HOLD_HOURS * 60 * 60 * 1000;
    await tx
      .update(waitlistEntries)
      .set({
        status: "held",
        // A hold never outlasts the start of the event.
        holdExpiresAt: new Date(Math.min(fullHold, event.startsAt.getTime())),
      })
      .where(eq(waitlistEntries.id, next.id));
    return seatsFree(tx, event.id);
  }

  const [row] = await tx
    .update(events)
    // The events_seats_free_lte_capacity CHECK is the backstop if this is ever
    // reached twice for one seat.
    .set({ seatsFree: sql`${events.seatsFree} + 1` })
    .where(eq(events.id, event.id))
    .returning({ seatsFree: events.seatsFree });
  return row.seatsFree;
}

export async function seatsFree(tx: Tx, eventId: number): Promise<number> {
  const [row] = await tx
    .select({ seatsFree: events.seatsFree })
    .from(events)
    .where(eq(events.id, eventId));
  return row.seatsFree;
}

/** Passes on every hold for this event that has run out. The caller must hold the event lock. */
export async function expireHolds(tx: Tx, event: LockedEvent, now: Date): Promise<number> {
  const expired = await tx
    .update(waitlistEntries)
    .set({ status: "expired" })
    .where(
      and(
        eq(waitlistEntries.eventId, event.id),
        eq(waitlistEntries.status, "held"),
        lte(waitlistEntries.holdExpiresAt, now)
      )
    )
    .returning({ id: waitlistEntries.id });

  for (let i = 0; i < expired.length; i++) await releaseSeat(tx, event, now);
  return expired.length;
}

/**
 * Expires overdue holds for every event, one short transaction per event. Each
 * write path already does this for the event it touches; this is for the events
 * nobody is touching. Safe to run at any time, from several places at once.
 */
export async function sweepExpiredHolds(now: Date = new Date()): Promise<number> {
  const due = await db
    .selectDistinct({ eventId: waitlistEntries.eventId })
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.status, "held"), lte(waitlistEntries.holdExpiresAt, now)));

  let released = 0;
  for (const { eventId } of due) {
    released += await db.transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      return event ? expireHolds(tx, event, now) : 0;
    });
  }
  return released;
}

/**
 * Join the queue for a sold-out event. Refused while a seat is free, which is
 * what keeps the queue fair: if a seat is free nobody is waiting, so a newcomer
 * can never take a seat past someone in line.
 */
export async function joinWaitlist(
  accountId: number,
  eventId: number,
  now: Date = new Date()
): Promise<JoinResult> {
  const refuse = (reason: JoinFailure) => ({ ok: false as const, reason });
  try {
    return await db.transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      if (!event?.isListed) return refuse("event_not_found");
      if (event.startsAt <= now) return refuse("event_started");

      const [ticket] = await tx
        .select({ id: tickets.id })
        .from(tickets)
        .where(
          and(
            eq(tickets.accountId, accountId),
            eq(tickets.eventId, eventId),
            eq(tickets.status, "active")
          )
        )
        .limit(1);
      if (ticket) return refuse("already_claimed");

      await expireHolds(tx, event, now);
      if ((await seatsFree(tx, eventId)) > 0) return refuse("seat_available");

      const [entry] = await tx
        .insert(waitlistEntries)
        .values({ accountId, eventId, joinedAt: now })
        .returning({ id: waitlistEntries.id });
      const [{ ahead }] = await tx
        .select({ ahead: count() })
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.eventId, eventId),
            eq(waitlistEntries.status, "waiting"),
            lt(waitlistEntries.id, entry.id)
          )
        );

      return { ok: true as const, entryId: entry.id, eventId, position: ahead + 1 };
    });
  } catch (error) {
    if (isUniqueViolation(error, OPEN_ENTRY_INDEX)) return refuse("already_waiting");
    throw error;
  }
}

/** Leave the queue, or give up a held seat, which then goes to the next in line. */
export async function leaveWaitlist(
  accountId: number,
  entryId: number,
  now: Date = new Date()
): Promise<LeaveResult> {
  return db.transaction(async (tx) => {
    const mine = and(eq(waitlistEntries.id, entryId), eq(waitlistEntries.accountId, accountId));
    const [entry] = await tx
      .select({ eventId: waitlistEntries.eventId })
      .from(waitlistEntries)
      .where(mine)
      .limit(1);
    const event = entry && (await lockEvent(tx, entry.eventId));
    if (!event) return { ok: false as const, reason: "not_found" as const };

    await expireHolds(tx, event, now);

    // Read the status only now: before the lock it could still have changed.
    const [current] = await tx
      .select({ status: waitlistEntries.status })
      .from(waitlistEntries)
      .where(mine);
    if (current.status !== "waiting" && current.status !== "held") {
      return { ok: false as const, reason: "already_closed" as const };
    }

    await tx.update(waitlistEntries).set({ status: "cancelled" }).where(mine);
    if (current.status === "held") await releaseSeat(tx, event, now);

    return { ok: true as const, entryId, eventId: event.id };
  });
}

export type WaitlistEntry = {
  id: number;
  eventId: number;
  eventTitle: string;
  venue: string;
  startsAt: Date;
  status: "waiting" | "held";
  /** 1 is next in line. Null once a seat is being held. */
  position: number | null;
  joinedAt: Date;
  holdExpiresAt: Date | null;
};

/** An account's open places in line for events that have not started, held seats first. */
export async function openEntries(
  accountId: number,
  now: Date = new Date()
): Promise<WaitlistEntry[]> {
  await sweepExpiredHolds(now);

  const rows = await db
    .select({
      id: waitlistEntries.id,
      eventId: waitlistEntries.eventId,
      eventTitle: events.title,
      venue: events.venue,
      startsAt: events.startsAt,
      status: waitlistEntries.status,
      joinedAt: waitlistEntries.joinedAt,
      holdExpiresAt: waitlistEntries.holdExpiresAt,
      position: sql<number>`(
        select count(*)::int from ${waitlistEntries} ahead
        where ahead.event_id = ${waitlistEntries.eventId}
          and ahead.status = 'waiting'
          and ahead.id <= ${waitlistEntries.id}
      )`,
    })
    .from(waitlistEntries)
    .innerJoin(events, eq(waitlistEntries.eventId, events.id))
    .where(
      and(
        eq(waitlistEntries.accountId, accountId),
        inArray(waitlistEntries.status, ["waiting", "held"]),
        eq(events.isListed, true),
        gt(events.startsAt, now)
      )
    )
    .orderBy(desc(eq(waitlistEntries.status, "held")), asc(events.startsAt));

  return rows.map((row) => ({
    ...row,
    status: row.status as "waiting" | "held",
    position: row.status === "held" ? null : row.position,
  }));
}

/** How many people are waiting for an event. */
export async function queueLength(eventId: number): Promise<number> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.eventId, eventId), eq(waitlistEntries.status, "waiting")));
  return n;
}
