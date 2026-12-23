# Design notes: lending copies and running a waitlist

This covers the one hard part of the project: deciding who gets a copy when
several people want it at the same moment. The API is described in
[`public/openapi.json`](../public/openapi.json).

## Requirements

1. A copy is never lent twice, and never lost.
2. A borrower has at most one active loan and one place in line per title.
3. When a copy comes back and people are waiting, the first in line gets it. A
   walk-up borrower cannot take it.
4. A held copy does not wait forever. After 48 hours it goes to the next person.
5. Repeating a request (a double click, a client retry) is harmless.

Not covered: notifying people that their copy is ready, and choosing between
several library branches.

## Model

A title has `total_copies` and `available_copies`, the number on the shelf.
Every other copy is accounted for by a row: an active loan in `borrowings`, or a
held copy in `reservations`.

```
total_copies = available_copies + active loans + ready reservations
```

A reservation moves through these states:

```
waiting ──> ready ──> fulfilled    collected as a loan
   │          ├─────> expired      not collected in 48 hours
   └──────────┴─────> cancelled    the borrower left
```

The queue is the set of `waiting` rows for a title in id order. Position is
computed when it is read, so nobody's row changes when someone ahead leaves.

The second rule that everything relies on: **if anyone is waiting, the shelf is
empty.** Joining is refused while a copy is free, and a returned copy goes to the
queue before the shelf. So the normal borrow path, which takes from the shelf,
can never jump the queue, and it needs no special case for it.

## Decision 1: lock the title, then act

Borrow, return, join, leave and expire all begin with

```sql
SELECT available_copies FROM books WHERE id = $1 FOR NO KEY UPDATE;
```

Operations on one title run one after another. Different titles do not affect
each other.

**What it replaced.** Borrowing used to be a single conditional update with no
separate lock:

```sql
UPDATE books SET available_copies = available_copies - 1
 WHERE id = $1 AND available_copies > 0;
```

That is still the statement that takes a copy, and it is enough when the counter
is the only state. The waitlist broke that assumption. "Is a copy free?" now
depends on two tables, and between reading one and writing the other, someone
else can act.

**It also fixed a deadlock.** The old return locked the loan row and then the
book. The old borrow locked the book and then, through the unique index, waited
on the loan row. One borrower returning and re-borrowing the same title at once
made Postgres abort a transaction with `40P01`. A loop of 50 such rounds hit it
71 times. With every path locking the title first there is no cycle to form, and
the same loop is now a regression test.

**Cost.** One more round trip per operation, and requests for the same title
queue up. For a library, contention on a single title is a handful of people.

**Considered instead**

| Option | Why not |
|---|---|
| `SERIALIZABLE` isolation | Correct, but every caller needs a retry loop, and conflicts would be commonest on exactly the popular titles. |
| Advisory locks | Same effect as the row lock, but nothing ties the lock number to the row, so a new code path can forget it without any sign. |
| A job queue with one worker | Turns "did I get the book?" into something the client has to poll for. |

## Decision 2: the database has the last word

The code above can have bugs, so the rules that can be written as constraints are:

| Rule | Constraint |
|---|---|
| `0 <= available <= total` | two `CHECK`s on `books` |
| One active loan per person and title | partial unique index on `borrowings` |
| One open place in line per person and title | partial unique index on `reservations` |
| A held copy has a deadline | `CHECK` on `reservations` |

The sum in the Model section spans three tables, which a `CHECK` cannot express.
The tests cover that one.

## Decision 3: expire holds when someone looks

There is no timer. Each write to a title first expires that title's overdue
holds, inside the same lock, and opening a book page or the loans page sweeps any
others that are due. A stale hold therefore cannot affect a decision, even if no
background job has ever run.

The gap is the catalogue list. It can show a title as out until someone opens the
book. `npm run db:expire-holds` closes that gap when run from a scheduler. It is
safe to run at any time.

## How it is tested

- **One case per rule**, with the clock passed in, so the 48-hour limit is
  checked to the millisecond without waiting.
- **Races**: 20 people joining at once, and the deadlock above.
- **A random run**: 12 borrowers and 600 operations, 20 at a time, on three
  titles. After every batch the test checks that all copies add up and that
  nobody waits while a copy is free. It is seeded, so a failure can be replayed,
  and it fails if the run never reached the interesting states.
- **Browser and API tests** against a production build. API responses are checked
  against `openapi.json`, so the documentation cannot drift from the code.

## If this had to grow

- **Notifications.** Add an outbox row in the same transaction that marks a
  reservation `ready`, and send from there. Sending mail inside the transaction
  would hold the title's lock while waiting on a mail server.
- **Very popular titles.** The per-title lock is the limit. Joining needs it only
  to order the queue, so that would be the first path to move off it.
