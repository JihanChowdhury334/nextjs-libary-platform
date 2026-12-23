import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { accounts, eventCategories, events, tickets, waitlistEntries } from "@/db/schema";

// Tests run against a real Postgres instance, not a mock. The invariants under
// test are database invariants: a fake would only prove the fake works.

/** The clock used by every test that does not need the real one. */
export const NOW = new Date("2027-01-04T09:00:00Z");
export const HOUR = 60 * 60 * 1000;
/** When test events start: a month after NOW, so holds are never cut short. */
export const STARTS_AT = new Date(NOW.getTime() + 30 * 24 * HOUR);

let accountSeq = 0;

export async function resetDatabase() {
  await db.execute(
    sql`truncate table ${waitlistEntries}, ${tickets}, ${events}, ${eventCategories}, ${accounts} restart identity cascade`
  );
  accountSeq = 0;
}

export async function createEvent(
  capacity: number,
  overrides: Partial<typeof events.$inferInsert> = {}
): Promise<number> {
  const [row] = await db
    .insert(events)
    .values({
      title: "Test Event",
      host: "Test Host",
      venue: "Test Hall",
      startsAt: STARTS_AT,
      capacity,
      seatsFree: capacity,
      ...overrides,
    })
    .returning({ id: events.id });
  return row.id;
}

export async function createAccounts(count: number): Promise<number[]> {
  const rows = await db
    .insert(accounts)
    .values(
      Array.from({ length: count }, () => ({
        name: `Person ${++accountSeq}`,
        email: `person${accountSeq}@test.local`,
        // Not a usable credential: these tests never go through sign-in.
        passwordHash: "not-a-real-hash",
      }))
    )
    .returning({ id: accounts.id });
  return rows.map((r) => r.id);
}

export async function seatsFreeAt(eventId: number): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(
    sql`select seats_free as n from ${events} where id = ${eventId}`
  );
  return rows[0].n;
}

export async function activeTickets(eventId: number): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${tickets} where event_id = ${eventId} and status = 'active'`
  );
  return rows[0].n;
}

/** Unwraps an `{ ok: true }` result, failing the test with the reason otherwise. */
export function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  assert.ok(result.ok, `expected success, got ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

export function reasonOf(result: { ok: boolean; reason?: string }): string | undefined {
  assert.equal(result.ok, false, `expected a refusal, got ${JSON.stringify(result)}`);
  return result.reason;
}

/** Every seat is free, ticketed or on hold, and nobody waits while one is free. */
export async function assertSeatsAddUp() {
  const { rows } = await db.execute<{
    id: number;
    capacity: number;
    free: number;
    ticketed: number;
    held: number;
    waiting: number;
  }>(sql`
    select e.id, e.capacity, e.seats_free as free,
      (select count(*)::int from tickets t where t.event_id = e.id and t.status = 'active') as ticketed,
      (select count(*)::int from waitlist_entries w where w.event_id = e.id and w.status = 'held') as held,
      (select count(*)::int from waitlist_entries w where w.event_id = e.id and w.status = 'waiting') as waiting
    from events e`);
  for (const row of rows) {
    assert.equal(row.free + row.ticketed + row.held, row.capacity, `seats lost: ${JSON.stringify(row)}`);
    assert.ok(row.free === 0 || row.waiting === 0, `queue skipped: ${JSON.stringify(row)}`);
  }
}

/**
 * Reads the seat counter on a loop while `work` runs, so the samples come from
 * committed state during the burst rather than only after it.
 */
export async function sampleWhile<T>(
  eventId: number,
  work: () => Promise<T>
): Promise<{ result: T; samples: number[] }> {
  const samples: number[] = [];
  let running = true;
  const sampler = (async () => {
    while (running) {
      samples.push(await seatsFreeAt(eventId));
      await new Promise((r) => setImmediate(r));
    }
  })();

  try {
    return { result: await work(), samples };
  } finally {
    running = false;
    await sampler;
  }
}

export const closePool = () => pool.end();
