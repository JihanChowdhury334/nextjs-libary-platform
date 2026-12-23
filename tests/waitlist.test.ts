import test, { after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { books, reservations } from "@/db/schema";
import { pgErrorOf } from "@/lib/db-errors";
import { borrowBook, returnBook } from "@/lib/loans";
import {
  HOLD_HOURS,
  joinWaitlist,
  leaveWaitlist,
  openReservations,
  sweepExpiredHolds,
} from "@/lib/waitlist";
import {
  availableCopies,
  closePool,
  createBook,
  createUsers,
  resetDatabase,
} from "./helpers.ts";

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2027-01-04T09:00:00Z");
const AFTER_HOLD = new Date(NOW.getTime() + HOLD_HOURS * HOUR + 1);

after(closePool);

/** Unwraps an `{ ok: true }` result, failing the test with the reason otherwise. */
function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  assert.ok(result.ok, `expected success, got ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

function reasonOf(result: { ok: boolean; reason?: string }): string | undefined {
  assert.equal(result.ok, false, `expected a refusal, got ${JSON.stringify(result)}`);
  return result.reason;
}

async function statusOf(reservationId: number): Promise<string> {
  const [row] = await db
    .select({ status: reservations.status })
    .from(reservations)
    .where(eq(reservations.id, reservationId));
  return row.status;
}

/** Every copy is on the shelf, on loan or on hold, and nobody waits while one is free. */
async function assertCopiesAddUp() {
  const { rows } = await db.execute<{
    id: number;
    total: number;
    shelf: number;
    loans: number;
    held: number;
    waiting: number;
  }>(sql`
    select b.id, b.total_copies as total, b.available_copies as shelf,
      (select count(*)::int from borrowings l where l.book_id = b.id and l.status = 'borrowed') as loans,
      (select count(*)::int from reservations r where r.book_id = b.id and r.status = 'ready') as held,
      (select count(*)::int from reservations r where r.book_id = b.id and r.status = 'waiting') as waiting
    from books b`);
  for (const row of rows) {
    assert.equal(row.shelf + row.loans + row.held, row.total, `copies lost: ${JSON.stringify(row)}`);
    assert.ok(row.shelf === 0 || row.waiting === 0, `queue skipped: ${JSON.stringify(row)}`);
  }
}

describe("waitlist", () => {
  let bookId: number;
  let holder: number;
  let first: number;
  let second: number;
  let stranger: number;
  let loanId: number;

  // One copy, already out on loan to `holder`.
  beforeEach(async () => {
    await resetDatabase();
    bookId = await createBook({ title: "The Only Copy", copies: 1 });
    [holder, first, second, stranger] = await createUsers(4);
    loanId = must(await borrowBook(holder, bookId, NOW)).borrowingId;
  });

  test("a returned copy is held for the first in line, not put on the shelf", async () => {
    const a = must(await joinWaitlist(first, bookId, NOW));
    const b = must(await joinWaitlist(second, bookId, NOW));
    assert.deepEqual([a.position, b.position], [1, 2]);

    assert.equal(must(await returnBook(holder, loanId, NOW)).availableCopies, 0);

    assert.equal(await statusOf(a.reservationId), "ready");
    assert.equal(await statusOf(b.reservationId), "waiting");
    // Neither someone new nor the next in line can take it.
    assert.equal(reasonOf(await borrowBook(stranger, bookId, NOW)), "unavailable");
    assert.equal(reasonOf(await borrowBook(second, bookId, NOW)), "unavailable");

    const loan = must(await borrowBook(first, bookId, NOW));
    assert.equal(loan.fromHold, true);
    assert.equal(await statusOf(a.reservationId), "fulfilled");
    await assertCopiesAddUp();
  });

  test("a hold that runs out passes to the next in line, then back to the shelf", async () => {
    const a = must(await joinWaitlist(first, bookId, NOW));
    const b = must(await joinWaitlist(second, bookId, NOW));
    must(await returnBook(holder, loanId, NOW));

    assert.equal(await sweepExpiredHolds(new Date(AFTER_HOLD.getTime() - 2)), 0, "one ms early");
    assert.equal(await sweepExpiredHolds(AFTER_HOLD), 1);
    assert.equal(await statusOf(a.reservationId), "expired");
    assert.equal(await statusOf(b.reservationId), "ready");

    // The second hold gets its own full window rather than what was left.
    assert.equal(await sweepExpiredHolds(AFTER_HOLD), 0);
    await sweepExpiredHolds(new Date(AFTER_HOLD.getTime() + HOLD_HOURS * HOUR));
    assert.equal(await statusOf(b.reservationId), "expired");
    assert.equal(await availableCopies(bookId), 1);
    await assertCopiesAddUp();
  });

  test("an expired hold cannot be collected, even if no sweep has run", async () => {
    must(await joinWaitlist(first, bookId, NOW));
    const b = must(await joinWaitlist(second, bookId, NOW));
    must(await returnBook(holder, loanId, NOW));

    assert.equal(reasonOf(await borrowBook(first, bookId, AFTER_HOLD)), "unavailable");
    assert.equal(await statusOf(b.reservationId), "ready", "the refused borrow still moved the queue on");
    await assertCopiesAddUp();
  });

  test("giving up a held copy hands it on; giving up a place does not", async () => {
    const a = must(await joinWaitlist(first, bookId, NOW));
    const b = must(await joinWaitlist(second, bookId, NOW));
    const c = must(await joinWaitlist(stranger, bookId, NOW));
    must(await leaveWaitlist(second, b.reservationId, NOW));
    assert.equal(await availableCopies(bookId), 0);

    must(await returnBook(holder, loanId, NOW));
    must(await leaveWaitlist(first, a.reservationId, NOW));
    assert.equal(await statusOf(c.reservationId), "ready");
    assert.equal(reasonOf(await leaveWaitlist(first, a.reservationId, NOW)), "already_closed");
    await assertCopiesAddUp();
  });

  test("joining is refused when it makes no sense", async () => {
    assert.equal(reasonOf(await joinWaitlist(holder, bookId, NOW)), "already_borrowed");
    assert.equal(reasonOf(await joinWaitlist(first, 999_999, NOW)), "book_not_found");

    must(await joinWaitlist(first, bookId, NOW));
    assert.equal(reasonOf(await joinWaitlist(first, bookId, NOW)), "already_waiting");

    const onShelf = await createBook({ title: "On The Shelf", copies: 1 });
    assert.equal(reasonOf(await joinWaitlist(first, onShelf, NOW)), "copy_available");
  });

  test("another borrower's reservation reports not_found and is left alone", async () => {
    const a = must(await joinWaitlist(first, bookId, NOW));
    assert.equal(reasonOf(await leaveWaitlist(second, a.reservationId, NOW)), "not_found");
    assert.equal(await statusOf(a.reservationId), "waiting");
  });

  test("a borrower sees their position move up, and held copies first", async () => {
    const other = await createBook({ title: "Another", copies: 1 });
    must(await borrowBook(stranger, other, NOW));
    must(await joinWaitlist(second, other, NOW));
    must(await joinWaitlist(first, bookId, NOW));
    must(await joinWaitlist(second, bookId, NOW));

    const view = async () =>
      (await openReservations(second, NOW)).map((r) => [r.bookTitle, r.status, r.position]);
    assert.deepEqual(await view(), [
      ["Another", "waiting", 1],
      ["The Only Copy", "waiting", 2],
    ]);

    must(await returnBook(holder, loanId, NOW));
    assert.deepEqual((await view())[1], ["The Only Copy", "waiting", 1]);

    must(await borrowBook(first, bookId, NOW));
    const [relay] = await openReservations(first, NOW);
    assert.equal(relay, undefined, "a collected hold leaves the list");
  });

  test("a withdrawn title can still be returned", async () => {
    await db.update(books).set({ isActive: false }).where(eq(books.id, bookId));
    must(await returnBook(holder, loanId, NOW));
    assert.equal(await availableCopies(bookId), 1);
  });

  test("the database rejects a hold with no deadline", async () => {
    await assert.rejects(
      () => db.insert(reservations).values({ userId: first, bookId, status: "ready" }),
      (error: unknown) => pgErrorOf(error)?.constraint === "reservations_ready_has_expiry"
    );
  });
});

describe("waitlist under concurrency", () => {
  beforeEach(resetDatabase);

  test("20 people join at once and every place in the queue is distinct", async () => {
    const bookId = await createBook({ title: "Wanted", copies: 1 });
    const [holder, ...queue] = await createUsers(21);
    must(await borrowBook(holder, bookId));

    const places = await Promise.all(queue.map((user) => joinWaitlist(user, bookId)));
    assert.deepEqual(
      places.map((p) => must(p).position).sort((a, b) => a - b),
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
  });

  test("returning and re-borrowing the same title at once never deadlocks", async () => {
    // Before every path locked the book first, a return held the loan row and
    // wanted the book while a borrow held the book and waited on the loan row's
    // unique index entry. Postgres killed one of them with SQLSTATE 40P01.
    const bookId = await createBook({ title: "Contended", copies: 5 });
    const [user] = await createUsers(1);

    for (let round = 0; round < 50; round++) {
      const loan = must(await borrowBook(user, bookId));
      await Promise.all([
        returnBook(user, loan.borrowingId),
        borrowBook(user, bookId),
        borrowBook(user, bookId),
      ]);
      // Leave the next round a clean slate, whichever way this one went.
      const { rows } = await db.execute<{ id: number }>(
        sql`select id from borrowings where user_id = ${user} and status = 'borrowed'`
      );
      for (const { id } of rows) must(await returnBook(user, id));
    }
    assert.equal(await availableCopies(bookId), 5);
  });

  test("600 random operations from 12 borrowers never lose or invent a copy", async (t) => {
    // Seeded, so a failure can be replayed.
    let seed = Number(process.env.WAITLIST_SEED ?? 20270104);
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];

    const bookIds = [
      await createBook({ title: "One", copies: 1 }),
      await createBook({ title: "Two", copies: 2 }),
      await createBook({ title: "Three", copies: 3 }),
    ];
    const userIds = await createUsers(12);
    const loans: { user: number; id: number }[] = [];
    const queued: { user: number; id: number }[] = [];
    let clock = NOW.getTime();
    const seen: Record<string, number> = {};
    const note = (what: string) => (seen[what] = (seen[what] ?? 0) + 1);

    for (let batch = 0; batch < 30; batch++) {
      clock += Math.floor(random() * 20) * HOUR;
      const now = new Date(clock);

      await Promise.all(
        Array.from({ length: 20 }, async () => {
          const user = pick(userIds);
          const bookId = pick(bookIds);
          const roll = random();
          if (roll < 0.4) {
            const result = await borrowBook(user, bookId, now);
            if (result.ok) loans.push({ user, id: result.borrowingId });
            note(result.ok ? (result.fromHold ? "collected" : "borrowed") : result.reason);
          } else if (roll < 0.65) {
            const result = await joinWaitlist(user, bookId, now);
            if (result.ok) queued.push({ user, id: result.reservationId });
            note(result.ok ? "joined" : result.reason);
          } else if (roll < 0.9 && loans.length > 0) {
            const loan = pick(loans);
            note((await returnBook(loan.user, loan.id, now)).ok ? "returned" : "already_returned");
          } else if (queued.length > 0) {
            const place = pick(queued);
            note((await leaveWaitlist(place.user, place.id, now)).ok ? "left" : "already_closed");
          }
        })
      );
      await assertCopiesAddUp();
    }

    // Guards against the test quietly not exercising the interesting paths.
    for (const outcome of ["borrowed", "collected", "joined", "returned", "left"]) {
      assert.ok(seen[outcome] > 0, `never saw "${outcome}": ${JSON.stringify(seen)}`);
    }
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(reservations)
      .where(eq(reservations.status, "expired"));
    assert.ok(n > 0, "no hold ever expired");
    t.diagnostic(`${JSON.stringify(seen)}, ${n} holds expired`);

  });
});
