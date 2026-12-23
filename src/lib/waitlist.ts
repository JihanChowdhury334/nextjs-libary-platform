import { and, asc, count, desc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { books, borrowings, reservations } from "@/db/schema";
import { isUniqueViolation } from "@/lib/db-errors";

/** How long a returned copy is put aside for the next person in the queue. */
export const HOLD_HOURS = 48;

/** Name of the partial unique index that enforces one open reservation per user+book. */
export const OPEN_RESERVATION_INDEX = "reservations_one_open_per_user_book";

const OPEN = ["waiting", "ready"] as const;

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type JoinFailure =
  | "book_not_found"
  | "copy_available"
  | "already_borrowed"
  | "already_waiting";

export type JoinResult =
  | { ok: true; reservationId: number; bookId: number; position: number }
  | { ok: false; reason: JoinFailure };

export type LeaveResult =
  | { ok: true; reservationId: number; bookId: number }
  | { ok: false; reason: "not_found" | "already_closed" };

/**
 * Locks one title for the rest of the transaction. Must be the first lock any
 * copy-moving transaction takes; that shared order is what rules out deadlocks.
 *
 * NO KEY UPDATE rather than UPDATE: it conflicts with itself, which is all that
 * is needed, but not with the key-share lock that a foreign key check takes.
 */
export async function lockBook(
  tx: Tx,
  bookId: number,
  { includeInactive = false } = {}
): Promise<{ availableCopies: number } | null> {
  const [book] = await tx
    .select({ availableCopies: books.availableCopies })
    .from(books)
    .where(
      includeInactive
        ? eq(books.id, bookId)
        : and(eq(books.id, bookId), eq(books.isActive, true))
    )
    .for("no key update");
  return book ?? null;
}

/**
 * Finds a home for one copy that has just come free: the head of the queue if
 * anyone is waiting, otherwise the shelf. Returns the resulting shelf count.
 * The caller must hold the book lock.
 */
export async function releaseCopy(tx: Tx, bookId: number, now: Date): Promise<number> {
  const [next] = await tx
    .select({ id: reservations.id })
    .from(reservations)
    .where(and(eq(reservations.bookId, bookId), eq(reservations.status, "waiting")))
    // Ids are handed out under the book lock, so id order is arrival order.
    .orderBy(asc(reservations.id))
    .limit(1);

  if (next) {
    await tx
      .update(reservations)
      .set({
        status: "ready",
        expiresAt: new Date(now.getTime() + HOLD_HOURS * 60 * 60 * 1000),
      })
      .where(eq(reservations.id, next.id));
  }

  const [book] = await tx
    .update(books)
    .set({
      // The books_available_lte_total CHECK is the backstop if this is ever
      // reached twice for one copy.
      availableCopies: next
        ? books.availableCopies
        : sql`${books.availableCopies} + 1`,
      updatedAt: now,
    })
    .where(eq(books.id, bookId))
    .returning({ availableCopies: books.availableCopies });
  return book.availableCopies;
}

/** Passes on every hold for this title that has run out. The caller must hold the book lock. */
export async function expireHolds(tx: Tx, bookId: number, now: Date): Promise<number> {
  const expired = await tx
    .update(reservations)
    .set({ status: "expired" })
    .where(
      and(
        eq(reservations.bookId, bookId),
        eq(reservations.status, "ready"),
        lte(reservations.expiresAt, now)
      )
    )
    .returning({ id: reservations.id });

  for (let i = 0; i < expired.length; i++) await releaseCopy(tx, bookId, now);
  return expired.length;
}

/**
 * Expires overdue holds across the whole catalogue, one short transaction per
 * title. Every write path already does this for the title it touches; this is
 * for the titles nobody is touching. Safe to run at any time, from several
 * places at once.
 */
export async function sweepExpiredHolds(now: Date = new Date()): Promise<number> {
  const due = await db
    .selectDistinct({ bookId: reservations.bookId })
    .from(reservations)
    .where(and(eq(reservations.status, "ready"), lte(reservations.expiresAt, now)));

  let released = 0;
  for (const { bookId } of due) {
    released += await db.transaction(async (tx) => {
      await lockBook(tx, bookId, { includeInactive: true });
      return expireHolds(tx, bookId, now);
    });
  }
  return released;
}

/**
 * Join the queue for a title. Only possible while no copy is on the shelf,
 * which is what keeps the queue fair: if a copy is free nobody is waiting, so a
 * walk-up borrower can never take a copy past someone in the queue.
 */
export async function joinWaitlist(
  userId: number,
  bookId: number,
  now: Date = new Date()
): Promise<JoinResult> {
  try {
    return await db.transaction(async (tx) => {
      const book = await lockBook(tx, bookId);
      if (!book) return { ok: false as const, reason: "book_not_found" as const };

      const loan = await tx
        .select({ id: borrowings.id })
        .from(borrowings)
        .where(
          and(
            eq(borrowings.userId, userId),
            eq(borrowings.bookId, bookId),
            eq(borrowings.status, "borrowed")
          )
        )
        .limit(1);
      if (loan.length > 0) return { ok: false as const, reason: "already_borrowed" as const };

      await expireHolds(tx, bookId, now);
      const [{ availableCopies }] = await tx
        .select({ availableCopies: books.availableCopies })
        .from(books)
        .where(eq(books.id, bookId));
      if (availableCopies > 0) return { ok: false as const, reason: "copy_available" as const };

      const [created] = await tx
        .insert(reservations)
        .values({ userId, bookId, reservedAt: now })
        .returning({ id: reservations.id });

      return {
        ok: true as const,
        reservationId: created.id,
        bookId,
        position: (await waitingAhead(tx, bookId, created.id)) + 1,
      };
    });
  } catch (error) {
    if (isUniqueViolation(error, OPEN_RESERVATION_INDEX)) {
      return { ok: false, reason: "already_waiting" };
    }
    throw error;
  }
}

/** Leave the queue, or give up a held copy, which then goes to the next in line. */
export async function leaveWaitlist(
  userId: number,
  reservationId: number,
  now: Date = new Date()
): Promise<LeaveResult> {
  return db.transaction(async (tx) => {
    const mine = and(eq(reservations.id, reservationId), eq(reservations.userId, userId));
    const [row] = await tx
      .select({ bookId: reservations.bookId })
      .from(reservations)
      .where(mine)
      .limit(1);
    if (!row) return { ok: false as const, reason: "not_found" as const };

    await lockBook(tx, row.bookId, { includeInactive: true });

    // Read the status only now: before the lock it could still have changed.
    const [current] = await tx
      .select({ status: reservations.status })
      .from(reservations)
      .where(mine);
    if (current.status !== "waiting" && current.status !== "ready") {
      return { ok: false as const, reason: "already_closed" as const };
    }

    await tx.update(reservations).set({ status: "cancelled" }).where(mine);
    if (current.status === "ready") await releaseCopy(tx, row.bookId, now);

    return { ok: true as const, reservationId, bookId: row.bookId };
  });
}

async function waitingAhead(
  executor: Tx | typeof db,
  bookId: number,
  reservationId: number
): Promise<number> {
  const [{ n }] = await executor
    .select({ n: count() })
    .from(reservations)
    .where(
      and(
        eq(reservations.bookId, bookId),
        eq(reservations.status, "waiting"),
        lt(reservations.id, reservationId)
      )
    );
  return n;
}

export type WaitlistEntry = {
  id: number;
  bookId: number;
  bookTitle: string;
  bookAuthor: string;
  status: "waiting" | "ready";
  /** 1 is next in line. Null once a copy is being held. */
  position: number | null;
  reservedAt: Date;
  expiresAt: Date | null;
};

/** A borrower's open reservations, held copies first. */
export async function openReservations(
  userId: number,
  now: Date = new Date()
): Promise<WaitlistEntry[]> {
  await sweepExpiredHolds(now);

  const rows = await db
    .select({
      id: reservations.id,
      bookId: reservations.bookId,
      bookTitle: books.title,
      bookAuthor: books.author,
      status: reservations.status,
      reservedAt: reservations.reservedAt,
      expiresAt: reservations.expiresAt,
      position: sql<number>`(
        select count(*)::int from ${reservations} ahead
        where ahead.book_id = ${reservations.bookId}
          and ahead.status = 'waiting'
          and ahead.id <= ${reservations.id}
      )`,
    })
    .from(reservations)
    .innerJoin(books, eq(reservations.bookId, books.id))
    .where(and(eq(reservations.userId, userId), inArray(reservations.status, [...OPEN])))
    .orderBy(desc(eq(reservations.status, "ready")), asc(reservations.id));

  return rows.map((row) => ({
    ...row,
    status: row.status as "waiting" | "ready",
    position: row.status === "ready" ? null : row.position,
  }));
}

/** How many people are waiting for a title. */
export async function queueLength(bookId: number): Promise<number> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(reservations)
    .where(and(eq(reservations.bookId, bookId), eq(reservations.status, "waiting")));
  return n;
}
