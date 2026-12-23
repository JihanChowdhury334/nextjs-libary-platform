import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { accounts, events, tickets, waitlistEntries } from "@/db/schema";
import { isUniqueViolation } from "@/lib/db-errors";
import { expireHolds, lockEvent, releaseSeat, seatsFree } from "@/lib/waitlist";

/** Name of the partial unique index that allows one active ticket per account and event. */
export const ACTIVE_TICKET_INDEX = "tickets_one_active_per_account_event";

export type ClaimFailure = "event_not_found" | "event_started" | "sold_out" | "already_claimed";

export type ClaimResult =
  | {
      ok: true;
      ticketId: number;
      eventId: number;
      seatsFree: number;
      /** True when the seat was being held for this person from the waitlist. */
      fromHold: boolean;
    }
  | { ok: false; reason: ClaimFailure };

export type CancelFailure = "not_found" | "already_cancelled" | "event_started";

export type CancelResult =
  | { ok: true; ticketId: number; eventId: number; seatsFree: number }
  | { ok: false; reason: CancelFailure };

/**
 * Claim one seat at an event.
 *
 * Every path that moves a seat (claim, cancel, join or leave the waitlist,
 * expire a hold) starts by locking the event row. Seats at one event are
 * therefore handed out strictly one at a time, and since every path takes that
 * lock first, no two of them can deadlock. docs/DESIGN.md has the longer story.
 *
 * The database still refuses to store a wrong answer if this code is wrong:
 *
 *  1. `seats_free` is only ever changed by a relative, conditional UPDATE, and
 *     CHECK constraints keep it between 0 and `capacity`.
 *  2. A partial unique index allows one active ticket per person and event. A
 *     duplicate INSERT raises unique_violation, which rolls back the decrement
 *     with it and is reported as `already_claimed`.
 */
export async function claimTicket(
  accountId: number,
  eventId: number,
  now: Date = new Date()
): Promise<ClaimResult> {
  const refuse = (reason: ClaimFailure) => ({ ok: false as const, reason });
  try {
    return await db.transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      if (!event?.isListed) return refuse("event_not_found");
      if (event.startsAt <= now) return refuse("event_started");

      await expireHolds(tx, event, now);

      // A seat held for this person was never put back on sale, so taking it
      // does not touch the counter.
      const held = await tx
        .update(waitlistEntries)
        .set({ status: "claimed" })
        .where(
          and(
            eq(waitlistEntries.accountId, accountId),
            eq(waitlistEntries.eventId, eventId),
            eq(waitlistEntries.status, "held")
          )
        )
        .returning({ id: waitlistEntries.id });
      const fromHold = held.length > 0;

      if (!fromHold) {
        const taken = await tx
          .update(events)
          .set({ seatsFree: sql`${events.seatsFree} - 1` })
          .where(and(eq(events.id, eventId), sql`${events.seatsFree} > 0`))
          .returning({ id: events.id });
        if (taken.length === 0) return refuse("sold_out");
      }

      const [ticket] = await tx
        .insert(tickets)
        .values({ accountId, eventId, claimedAt: now })
        .returning({ id: tickets.id });

      return {
        ok: true as const,
        ticketId: ticket.id,
        eventId,
        seatsFree: await seatsFree(tx, eventId),
        fromHold,
      };
    });
  } catch (error) {
    // The transaction rolled back, so the decrement above is undone.
    if (isUniqueViolation(error, ACTIVE_TICKET_INDEX)) return refuse("already_claimed");
    throw error;
  }
}

/**
 * Cancel a ticket, and offer the seat to the next person in line if there is
 * one. Safe to repeat: the status change is a conditional UPDATE, so only the
 * first call matches a row and a replayed request can never free a second seat.
 */
export async function cancelTicket(
  accountId: number,
  ticketId: number,
  now: Date = new Date()
): Promise<CancelResult> {
  const refuse = (reason: CancelFailure) => ({ ok: false as const, reason });
  return db.transaction(async (tx) => {
    // Read the event id first so that the event is locked before the ticket. A
    // ticket never changes event, so there is nothing stale to act on here.
    const [ticket] = await tx
      .select({ eventId: tickets.eventId })
      .from(tickets)
      .where(and(eq(tickets.id, ticketId), eq(tickets.accountId, accountId)))
      .limit(1);
    const event = ticket && (await lockEvent(tx, ticket.eventId));
    if (!event) return refuse("not_found");
    if (event.startsAt <= now) return refuse("event_started");

    const cancelled = await tx
      .update(tickets)
      .set({ status: "cancelled", cancelledAt: now })
      .where(and(eq(tickets.id, ticketId), eq(tickets.status, "active")))
      .returning({ id: tickets.id });
    if (cancelled.length === 0) return refuse("already_cancelled");

    await expireHolds(tx, event, now);
    return {
      ok: true as const,
      ticketId,
      eventId: event.id,
      seatsFree: await releaseSeat(tx, event, now),
    };
  });
}

const ticketFields = {
  id: tickets.id,
  status: tickets.status,
  claimedAt: tickets.claimedAt,
  cancelledAt: tickets.cancelledAt,
  eventId: events.id,
  eventTitle: events.title,
  host: events.host,
  venue: events.venue,
  startsAt: events.startsAt,
};

/** Every ticket an account has claimed, newest first. */
export async function ticketsOf(accountId: number) {
  return db
    .select(ticketFields)
    .from(tickets)
    .innerJoin(events, eq(tickets.eventId, events.id))
    .where(eq(tickets.accountId, accountId))
    .orderBy(desc(tickets.claimedAt), desc(tickets.id));
}

/** One ticket with its holder's name, or null when it is not this account's. */
export async function ticketOf(accountId: number, ticketId: number) {
  const [ticket] = await db
    .select({ ...ticketFields, holder: accounts.name })
    .from(tickets)
    .innerJoin(events, eq(tickets.eventId, events.id))
    .innerJoin(accounts, eq(tickets.accountId, accounts.id))
    .where(and(eq(tickets.id, ticketId), eq(tickets.accountId, accountId)))
    .limit(1);
  return ticket ?? null;
}

/** The account's active ticket for an event, if it has one. */
export async function activeTicketId(accountId: number, eventId: number): Promise<number | null> {
  const [ticket] = await db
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
  return ticket?.id ?? null;
}
