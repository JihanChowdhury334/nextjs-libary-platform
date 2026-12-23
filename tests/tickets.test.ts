import test, { after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, tickets } from "@/db/schema";
import { pgErrorOf } from "@/lib/db-errors";
import { cancelTicket, claimTicket, ticketOf } from "@/lib/tickets";
import {
  NOW,
  STARTS_AT,
  activeTickets,
  closePool,
  createAccounts,
  createEvent,
  must,
  reasonOf,
  resetDatabase,
  sampleWhile,
  seatsFreeAt,
} from "./helpers.ts";

const RACERS = 20;

beforeEach(resetDatabase);
after(closePool);

/** Expects Postgres itself to refuse, naming the constraint that did it. */
const rejectedBy = (constraint: string) => (error: unknown) => {
  assert.equal(pgErrorOf(error)?.constraint, constraint);
  return true;
};

describe("claiming under concurrency", () => {
  for (const capacity of [1, 5]) {
    test(`${RACERS} people race for ${capacity} seat(s): exactly ${capacity} get in`, async () => {
      const eventId = await createEvent(capacity);
      const people = await createAccounts(RACERS);

      const { result: results, samples } = await sampleWhile(eventId, () =>
        Promise.all(people.map((id) => claimTicket(id, eventId, NOW)))
      );

      assert.equal(results.filter((r) => r.ok).length, capacity);
      assert.equal(
        results.filter((r) => !r.ok && r.reason === "sold_out").length,
        RACERS - capacity,
        "everyone else is told it is sold out"
      );
      assert.equal(await seatsFreeAt(eventId), 0);
      assert.equal(await activeTickets(eventId), capacity);
      assert.ok(samples.length > 0, "the sampler took at least one reading");
      assert.ok(samples.every((s) => s >= 0 && s <= capacity), `out of range: ${samples}`);
    });
  }

  test(`one person clicking ${RACERS} times at once gets one ticket`, async () => {
    const eventId = await createEvent(5);
    const [person] = await createAccounts(1);

    const results = await Promise.all(
      Array.from({ length: RACERS }, () => claimTicket(person, eventId, NOW))
    );

    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(await seatsFreeAt(eventId), 4, "only one seat was used");
    assert.equal(await activeTickets(eventId), 1);
  });
});

describe("claiming", () => {
  test("a second ticket for the same event is refused and costs no seat", async () => {
    const eventId = await createEvent(5);
    const [person] = await createAccounts(1);
    must(await claimTicket(person, eventId, NOW));

    assert.equal(reasonOf(await claimTicket(person, eventId, NOW)), "already_claimed");
    assert.equal(await seatsFreeAt(eventId), 4);
  });

  test("a cancelled ticket does not block a new one", async () => {
    const eventId = await createEvent(5);
    const [person] = await createAccounts(1);
    const { ticketId } = must(await claimTicket(person, eventId, NOW));
    must(await cancelTicket(person, ticketId, NOW));

    must(await claimTicket(person, eventId, NOW));
    assert.equal(await seatsFreeAt(eventId), 4);
  });

  test("tickets close the moment the event starts", async () => {
    const eventId = await createEvent(5);
    const [early, late] = await createAccounts(2);
    const lastMoment = new Date(STARTS_AT.getTime() - 1);

    const { ticketId } = must(await claimTicket(early, eventId, lastMoment));
    assert.equal(reasonOf(await claimTicket(late, eventId, STARTS_AT)), "event_started");
    assert.equal(reasonOf(await cancelTicket(early, ticketId, STARTS_AT)), "event_started");
    assert.equal(await seatsFreeAt(eventId), 4);
  });

  test("an unlisted or missing event is not found", async () => {
    const hidden = await createEvent(5, { isListed: false });
    const [person] = await createAccounts(1);
    assert.equal(reasonOf(await claimTicket(person, hidden, NOW)), "event_not_found");
    assert.equal(reasonOf(await claimTicket(person, 999_999, NOW)), "event_not_found");
  });
});

describe("cancelling", () => {
  let eventId: number;
  let person: number;
  let ticketId: number;

  beforeEach(async () => {
    eventId = await createEvent(1);
    [person] = await createAccounts(1);
    ticketId = must(await claimTicket(person, eventId, NOW)).ticketId;
  });

  test("cancelling twice frees one seat", async () => {
    assert.equal(must(await cancelTicket(person, ticketId, NOW)).seatsFree, 1);
    assert.equal(reasonOf(await cancelTicket(person, ticketId, NOW)), "already_cancelled");
    assert.equal(await seatsFreeAt(eventId), 1);
  });

  test(`${RACERS} cancellations of one ticket at once free one seat`, async () => {
    const results = await Promise.all(
      Array.from({ length: RACERS }, () => cancelTicket(person, ticketId, NOW))
    );
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(await seatsFreeAt(eventId), 1);
    assert.equal(await activeTickets(eventId), 0);
  });

  test("another person can neither see nor cancel the ticket", async () => {
    const [stranger] = await createAccounts(1);
    assert.equal(await ticketOf(stranger, ticketId), null);
    assert.equal(reasonOf(await cancelTicket(stranger, ticketId, NOW)), "not_found");
    assert.equal((await ticketOf(person, ticketId))?.status, "active");
    assert.equal(await seatsFreeAt(eventId), 0);
  });

  test("a ticket for an event that was taken down can still be cancelled", async () => {
    await db.update(events).set({ isListed: false }).where(eq(events.id, eventId));
    must(await cancelTicket(person, ticketId, NOW));
    assert.equal(await seatsFreeAt(eventId), 1);
  });
});

describe("the database refuses bad data on its own", () => {
  test("a second active ticket", async () => {
    const eventId = await createEvent(5);
    const [accountId] = await createAccounts(1);
    must(await claimTicket(accountId, eventId, NOW));
    await assert.rejects(
      () => db.insert(tickets).values({ accountId, eventId }),
      rejectedBy("tickets_one_active_per_account_event")
    );
  });

  for (const [seats, constraint] of [
    [-1, "events_seats_free_non_negative"],
    [2, "events_seats_free_lte_capacity"],
  ] as const) {
    test(`${seats} free seats out of 1`, async () => {
      const eventId = await createEvent(1);
      await assert.rejects(
        () => db.execute(sql`update events set seats_free = ${seats} where id = ${eventId}`),
        rejectedBy(constraint)
      );
    });
  }
});
