import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { books, borrowings, reservations } from "@/db/schema";
import { isUniqueViolation } from "@/lib/db-errors";
import { expireHolds, lockBook, releaseCopy } from "@/lib/waitlist";

/** Days a loan runs before it is due. */
export const LOAN_PERIOD_DAYS = 14;

/** Name of the partial unique index that enforces one active loan per user+book. */
export const ACTIVE_LOAN_INDEX = "borrowings_one_active_loan_per_user_book";

export type BorrowFailure =
  | "book_not_found"
  | "unavailable"
  | "already_borrowed";

export type BorrowResult =
  | {
      ok: true;
      borrowingId: number;
      bookId: number;
      dueDate: string;
      availableCopies: number;
      /** True when this loan collected a copy that was being held from the waitlist. */
      fromHold: boolean;
    }
  | { ok: false; reason: BorrowFailure };

export type ReturnFailure = "not_found" | "already_returned";

export type ReturnResult =
  | { ok: true; borrowingId: number; bookId: number; availableCopies: number }
  | { ok: false; reason: ReturnFailure };

export function dueDateFrom(borrowedAt: Date): string {
  const due = new Date(borrowedAt);
  due.setUTCDate(due.getUTCDate() + LOAN_PERIOD_DAYS);
  return due.toISOString().slice(0, 10);
}

/** The due date of the borrower's active loan of a book, or null without one. */
export async function activeLoanDueDate(userId: number, bookId: number): Promise<string | null> {
  const [loan] = await db
    .select({ dueDate: borrowings.dueDate })
    .from(borrowings)
    .where(
      and(
        eq(borrowings.userId, userId),
        eq(borrowings.bookId, bookId),
        eq(borrowings.status, "borrowed")
      )
    )
    .limit(1);
  return loan?.dueDate ?? null;
}

/**
 * Borrow one copy of a book.
 *
 * Every path that moves a copy (borrow, return, join or leave the waitlist,
 * expire a hold) starts by locking the book row. Copies of one title are
 * therefore handed out strictly one at a time, and since every path takes that
 * lock first, no two of them can deadlock. docs/DESIGN.md has the longer story,
 * including why the first version of this function did not need the lock.
 *
 * The database still refuses to store a wrong answer if this code is wrong:
 *
 *  1. `available_copies` is only ever changed by a relative, conditional UPDATE,
 *     and a CHECK constraint keeps it between 0 and `total_copies`.
 *  2. A partial unique index allows one active loan per borrower and title. A
 *     duplicate INSERT raises unique_violation, which rolls back the decrement
 *     with it and is reported as `already_borrowed`.
 */
export async function borrowBook(
  userId: number,
  bookId: number,
  now: Date = new Date()
): Promise<BorrowResult> {
  try {
    return await db.transaction(async (tx) => {
      const book = await lockBook(tx, bookId);
      if (!book) return { ok: false as const, reason: "book_not_found" as const };

      await expireHolds(tx, bookId, now);

      // A copy held for this borrower already left the shelf when the previous
      // borrower returned it, so collecting it does not touch the counter.
      const collected = await tx
        .update(reservations)
        .set({ status: "fulfilled" })
        .where(
          and(
            eq(reservations.userId, userId),
            eq(reservations.bookId, bookId),
            eq(reservations.status, "ready")
          )
        )
        .returning({ id: reservations.id });
      const fromHold = collected.length > 0;

      let availableCopies: number;
      if (fromHold) {
        [{ availableCopies }] = await tx
          .select({ availableCopies: books.availableCopies })
          .from(books)
          .where(eq(books.id, bookId));
      } else {
        const claimed = await tx
          .update(books)
          .set({
            availableCopies: sql`${books.availableCopies} - 1`,
            updatedAt: now,
          })
          .where(and(eq(books.id, bookId), sql`${books.availableCopies} > 0`))
          .returning({ availableCopies: books.availableCopies });

        if (claimed.length === 0) {
          return { ok: false as const, reason: "unavailable" as const };
        }
        availableCopies = claimed[0].availableCopies;
      }

      const [loan] = await tx
        .insert(borrowings)
        .values({ userId, bookId, dueDate: dueDateFrom(now), status: "borrowed" })
        .returning({ id: borrowings.id, dueDate: borrowings.dueDate });

      return {
        ok: true as const,
        borrowingId: loan.id,
        bookId,
        dueDate: loan.dueDate,
        availableCopies,
        fromHold,
      };
    });
  } catch (error) {
    if (isUniqueViolation(error, ACTIVE_LOAN_INDEX)) {
      // The transaction rolled back, so the decrement above is undone.
      return { ok: false, reason: "already_borrowed" };
    }
    throw error;
  }
}

/**
 * Return a loan, and hand the copy to the next person waiting for it if there
 * is one. Idempotent: the status change is a conditional UPDATE guarded by
 * `status = 'borrowed'`, so only the first call matches a row and a replayed
 * request can never release a second copy.
 */
export async function returnBook(
  userId: number,
  borrowingId: number,
  now: Date = new Date()
): Promise<ReturnResult> {
  return db.transaction(async (tx) => {
    // Read the book id first so that the book is locked before the loan. A loan
    // never changes book, so there is nothing stale to act on here.
    const [loan] = await tx
      .select({ bookId: borrowings.bookId })
      .from(borrowings)
      .where(and(eq(borrowings.id, borrowingId), eq(borrowings.userId, userId)))
      .limit(1);
    if (!loan) return { ok: false as const, reason: "not_found" as const };

    // A withdrawn title can still be returned.
    await lockBook(tx, loan.bookId, { includeInactive: true });

    const closed = await tx
      .update(borrowings)
      .set({ status: "returned", returnedAt: now })
      .where(and(eq(borrowings.id, borrowingId), eq(borrowings.status, "borrowed")))
      .returning({ id: borrowings.id });
    if (closed.length === 0) {
      return { ok: false as const, reason: "already_returned" as const };
    }

    await expireHolds(tx, loan.bookId, now);
    const availableCopies = await releaseCopy(tx, loan.bookId, now);

    return {
      ok: true as const,
      borrowingId,
      bookId: loan.bookId,
      availableCopies,
    };
  });
}
