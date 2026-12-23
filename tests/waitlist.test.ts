import test, { after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, waitlistEntries } from "@/db/schema";
import { pgErrorOf } from "@/lib/db-errors";
import { cancelTicket, claimTicket } from "@/lib/tickets";
import {
  HOLD_HOURS,
  joinWaitlist,
  leaveWaitlist,
  openEntries,
  sweepExpiredHolds,
} from "@/lib/waitlist";
import {
  HOUR,
  NOW,
  STARTS_AT,
  assertSeatsAddUp,
  closePool,
  createAccounts,
  createEvent,
  must,
  reasonOf,
  resetDatabase,
  seatsFreeAt,
} from "./helpers.ts";

const AFTER_HOLD = new Date(NOW.getTime() + HOLD_HOURS * HOUR);

beforeEach(resetDatabase);
after(closePool);

async function entry(id: number) {
  const [row] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, id));
  return row;
}
const statusOf = async (id: number) => (await entry(id)).status;

describe("waitlist", () => {
  let eventId: number;
  let holder: number;
  let first: number;
  let second: number;
  let stranger: number;
  let ticketId: number;

  // One seat, and `holder` has the ticket.
  beforeEach(async () => {
    eventId = await createEvent(1);
    [holder, first, second, stranger] = await createAccounts(4);
    ticketId = must(await claimTicket(holder, eventId, NOW)).ticketId;
  });

  test("a freed seat is held for the first in line, not put back on sale", async () => {
    const a = must(await joinWaitlist(first, eventId, NOW));
    const b = must(await joinWaitlist(second, eventId, NOW));
    assert.deepEqual([a.position, b.position], [1, 2]);

    assert.equal(must(await cancelTicket(holder, ticketId, NOW)).seatsFree, 0);
    assert.equal(await statusOf(a.entryId), "held");
    assert.equal(await statusOf(b.entryId), "waiting");
    // Neither someone new nor the next in line can take it.
    assert.equal(reasonOf(await claimTicket(stranger, eventId, NOW)), "sold_out");
    assert.equal(reasonOf(await claimTicket(second, eventId, NOW)), "sold_out");

    assert.equal(must(await claimTicket(first, eventId, NOW)).fromHold, true);
    assert.equal(await statusOf(a.entryId), "claimed");
    await assertSeatsAddUp();
  });

  test("a hold that runs out passes to the next in line, then back on sale", async () => {
    const a = must(await joinWaitlist(first, eventId, NOW));
    const b = must(await joinWaitlist(second, eventId, NOW));
    must(await cancelTicket(holder, ticketId, NOW));

    assert.equal(await sweepExpiredHolds(new Date(AFTER_HOLD.getTime() - 1)), 0, "one ms early");
    assert.equal(await sweepExpiredHolds(AFTER_HOLD), 1);
    assert.equal(await statusOf(a.entryId), "expired");
    assert.equal(await statusOf(b.entryId), "held");

    // The second hold gets its own full window rather than what was left.
    assert.equal(await sweepExpiredHolds(AFTER_HOLD), 0);
    assert.equal(await sweepExpiredHolds(new Date(AFTER_HOLD.getTime() + HOLD_HOURS * HOUR)), 1);
    assert.equal(await seatsFreeAt(eventId), 1);
    await assertSeatsAddUp();
  });

  test("an expired hold cannot be used, even if no sweep has run", async () => {
    must(await joinWaitlist(first, eventId, NOW));
    const b = must(await joinWaitlist(second, eventId, NOW));
    must(await cancelTicket(holder, ticketId, NOW));

    assert.equal(reasonOf(await claimTicket(first, eventId, AFTER_HOLD)), "sold_out");
    assert.equal(await statusOf(b.entryId), "held", "the refused claim still moved the queue on");
    await assertSeatsAddUp();
  });

  test("a hold never outlasts the start of the event", async () => {
    const a = must(await joinWaitlist(first, eventId, NOW));
    const b = must(await joinWaitlist(second, eventId, NOW));
    const anHourBefore = new Date(STARTS_AT.getTime() - HOUR);
    must(await cancelTicket(holder, ticketId, anHourBefore));
    assert.deepEqual((await entry(a.entryId)).holdExpiresAt, STARTS_AT);

    // Too late for anyone else to use it, so it is not offered on.
    assert.equal(await sweepExpiredHolds(STARTS_AT), 1);
    assert.equal(await statusOf(b.entryId), "waiting");
    assert.equal(await seatsFreeAt(eventId), 1);
  });

  test("giving up a held seat hands it on; giving up a place does not", async () => {
    const a = must(await joinWaitlist(first, eventId, NOW));
    const b = must(await joinWaitlist(second, eventId, NOW));
    const c = must(await joinWaitlist(stranger, eventId, NOW));
    must(await leaveWaitlist(second, b.entryId, NOW));
    assert.equal(await seatsFreeAt(eventId), 0);

    must(await cancelTicket(holder, ticketId, NOW));
    must(await leaveWaitlist(first, a.entryId, NOW));
    assert.equal(await statusOf(c.entryId), "held");
    assert.equal(reasonOf(await leaveWaitlist(first, a.entryId, NOW)), "already_closed");
    await assertSeatsAddUp();
  });

  test("joining is refused when it makes no sense", async () => {
    assert.equal(reasonOf(await joinWaitlist(holder, eventId, NOW)), "already_claimed");
    assert.equal(reasonOf(await joinWaitlist(first, 999_999, NOW)), "event_not_found");
    assert.equal(reasonOf(await joinWaitlist(first, eventId, STARTS_AT)), "event_started");

    must(await joinWaitlist(first, eventId, NOW));
    assert.equal(reasonOf(await joinWaitlist(first, eventId, NOW)), "already_waiting");

    const roomy = await createEvent(1);
    assert.equal(reasonOf(await joinWaitlist(first, roomy, NOW)), "seat_available");
  });

  test("someone else's place in line reports not_found and is left alone", async () => {
    const a = must(await joinWaitlist(first, eventId, NOW));
    assert.equal(reasonOf(await leaveWaitlist(second, a.entryId, NOW)), "not_found");
    assert.equal(await statusOf(a.entryId), "waiting");
  });

  test("people see their position move up, held seats first, and past events not at all", async () => {
    const sooner = await createEvent(1, { title: "Sooner", startsAt: new Date(STARTS_AT.getTime() - HOUR) });
    must(await claimTicket(stranger, sooner, NOW));
    must(await joinWaitlist(second, sooner, NOW));
    must(await joinWaitlist(first, eventId, NOW));
    must(await joinWaitlist(second, eventId, NOW));

    const view = async (now = NOW) =>
      (await openEntries(second, now)).map((e) => [e.eventTitle, e.status, e.position]);
    assert.deepEqual(await view(), [["Sooner", "waiting", 1], ["Test Event", "waiting", 2]]);

    must(await cancelTicket(holder, ticketId, NOW));
    const taken = must(await claimTicket(first, eventId, NOW));
    assert.deepEqual((await view())[1], ["Test Event", "waiting", 1]);
    assert.deepEqual(await openEntries(first, NOW), [], "a claimed seat leaves the list");

    must(await cancelTicket(first, taken.ticketId, NOW));
    assert.deepEqual((await view())[0], ["Test Event", "held", null]);
    assert.deepEqual(await view(STARTS_AT), []);
  });

  test("nobody is offered a seat at an event that was taken down", async () => {
    const a = must(await joinWaitlist(first, eventId, NOW));
    await db.update(events).set({ isListed: false }).where(eq(events.id, eventId));
    must(await cancelTicket(holder, ticketId, NOW));
    assert.equal(await statusOf(a.entryId), "waiting");
    assert.equal(await seatsFreeAt(eventId), 1);
  });

  test("the database rejects a hold with no deadline", async () => {
    await assert.rejects(
      () => db.insert(waitlistEntries).values({ accountId: first, eventId, status: "held" }),
      (error: unknown) => pgErrorOf(error)?.constraint === "waitlist_hold_has_deadline"
    );
  });
});

describe("waitlist under concurrency", () => {
  test("20 people join at once and every place in line is distinct", async () => {
    const eventId = await createEvent(1);
    const [holder, ...queue] = await createAccounts(21);
    must(await claimTicket(holder, eventId, NOW));

    const places = await Promise.all(queue.map((id) => joinWaitlist(id, eventId, NOW)));
    assert.deepEqual(
      places.map((p) => must(p).position).sort((a, b) => a - b),
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
  });

  test("cancelling and re-claiming the same event at once never deadlocks", async () => {
    // Before every path locked the event first, a cancellation held the ticket
    // row and wanted the event while a claim held the event and waited on the
    // ticket's unique index entry. Postgres killed one of them with 40P01.
    const eventId = await createEvent(5);
    const [person] = await createAccounts(1);

    for (let round = 0; round < 50; round++) {
      const { ticketId } = must(await claimTicket(person, eventId, NOW));
      await Promise.all([
        cancelTicket(person, ticketId, NOW),
        claimTicket(person, eventId, NOW),
        claimTicket(person, eventId, NOW),
      ]);
      // Leave the next round a clean slate, whichever way this one went.
      const { rows } = await db.execute<{ id: number }>(
        sql`select id from tickets where account_id = ${person} and status = 'active'`
      );
      for (const { id } of rows) must(await cancelTicket(person, id, NOW));
    }
    assert.equal(await seatsFreeAt(eventId), 5);
  });

  test("600 random operations by 12 people never lose or invent a seat", async (t) => {
    // Seeded, so a failure can be replayed.
    let seed = Number(process.env.WAITLIST_SEED ?? 20270104);
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];

    const farOff = { startsAt: new Date(NOW.getTime() + 365 * 24 * HOUR) };
    const eventIds = [
      await createEvent(1, farOff),
      await createEvent(2, farOff),
      await createEvent(3, farOff),
    ];
    const people = await createAccounts(12);
    const claimed: { person: number; id: number }[] = [];
    const queued: { person: number; id: number }[] = [];
    let clock = NOW.getTime();
    const seen: Record<string, number> = {};
    const note = (what: string) => (seen[what] = (seen[what] ?? 0) + 1);

    for (let batch = 0; batch < 30; batch++) {
      clock += Math.floor(random() * 20) * HOUR;
      const now = new Date(clock);

      await Promise.all(
        Array.from({ length: 20 }, async () => {
          const person = pick(people);
          const eventId = pick(eventIds);
          const roll = random();
          if (roll < 0.4) {
            const result = await claimTicket(person, eventId, now);
            if (result.ok) claimed.push({ person, id: result.ticketId });
            note(result.ok ? (result.fromHold ? "claimed a hold" : "claimed") : result.reason);
          } else if (roll < 0.65) {
            const result = await joinWaitlist(person, eventId, now);
            if (result.ok) queued.push({ person, id: result.entryId });
            note(result.ok ? "joined" : result.reason);
          } else if (roll < 0.9 && claimed.length > 0) {
            const ticket = pick(claimed);
            const result = await cancelTicket(ticket.person, ticket.id, now);
            note(result.ok ? "cancelled" : result.reason);
          } else if (queued.length > 0) {
            const place = pick(queued);
            const result = await leaveWaitlist(place.person, place.id, now);
            note(result.ok ? "left" : result.reason);
          }
        })
      );
      await assertSeatsAddUp();
    }

    // Guards against the test quietly not exercising the interesting paths.
    for (const outcome of ["claimed", "claimed a hold", "joined", "cancelled", "left"]) {
      assert.ok(seen[outcome] > 0, `never saw "${outcome}": ${JSON.stringify(seen)}`);
    }
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(waitlistEntries)
      .where(eq(waitlistEntries.status, "expired"));
    assert.ok(n > 0, "no hold ever expired");
    t.diagnostic(`${JSON.stringify(seen)}, ${n} holds expired`);
  });
});
