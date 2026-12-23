# Design notes: handing out seats and running a waitlist

This covers the one hard part of the project: deciding who gets a seat when several
people want it at the same moment. The API is described in
[`public/openapi.json`](../public/openapi.json).

## Requirements

1. A seat is never given out twice, and never lost.
2. A person has at most one active ticket and one place in line per event.
3. When a seat frees up and people are waiting, the first in line gets it. A newcomer
   cannot take it.
4. A held seat does not wait forever. After 48 hours it goes to the next person, and no
   hold outlasts the start of the event.
5. Repeating a request (a double click, a client retry) is harmless.

Not covered: payments, choosing a particular seat, and telling people that a seat is
being held for them.

## Model

An event has a `capacity` and `seats_free`. Every other seat is accounted for by a row:
an active ticket in `tickets`, or a held seat in `waitlist_entries`.

```
capacity = seats_free + active tickets + held seats
```

A place in line moves through these states:

```
waiting ──> held ──> claimed      the person took the seat
   │          ├────> expired      not claimed in time
   └──────────┴────> cancelled    the person left
```

The queue is the set of `waiting` rows for an event in id order. Position is computed
when it is read, so nobody's row changes when someone ahead leaves.

The rule that everything relies on: **if anyone is waiting for an event that is still
open, no seat is free.** Joining is refused while a seat is free, and a cancelled seat
goes to the queue before it goes back on sale. So the normal claim, which takes a free
seat, can never jump the queue, and needs no special case for it.

## Decision 1: lock the event, then act

Claim, cancel, join, leave and expire all begin by locking the event's row with
`SELECT ... FOR NO KEY UPDATE`. Operations on one event run one after another. Different
events do not affect each other.

**Why the conditional update is not enough.** This statement takes a seat safely on its
own, and it is still how one is taken:

```sql
UPDATE events SET seats_free = seats_free - 1
 WHERE id = $1 AND seats_free > 0;
```

It is enough while the counter is the only state. With a waitlist, "is a seat free for
this person?" depends on two tables, and between reading one and writing the other,
someone else can act.

**It also prevents a deadlock.** The first version of this code, when it still lent
library books, had one. Returning locked the loan row and then the book. Borrowing
locked the book and then waited on the loan row through the unique index. One person
doing both at once made Postgres abort a transaction with `40P01`; a loop of 50 such
rounds hit it 71 times. With every path taking the same lock first there is no cycle to
form. The loop is now a regression test, with tickets.

**Cost.** One more round trip per operation, and requests for the same event queue up.
That is fine for rooms of tens or hundreds of seats. It would not be for a stadium sale,
see the last section.

**Considered instead**

| Option | Why not |
|---|---|
| `SERIALIZABLE` isolation | Correct, but every caller needs a retry loop, and conflicts would be commonest on exactly the popular events. |
| Advisory locks | Same effect as the row lock, but nothing ties the lock number to the row, so a new code path can forget it without any sign. |
| A job queue with one worker | Turns "did I get the seat?" into something the client has to poll for. |

## Decision 2: the database has the last word

The code above can have bugs, so the rules that can be written as constraints are:

| Rule | Constraint |
|---|---|
| `0 <= seats_free <= capacity` | two `CHECK`s on `events` |
| One active ticket per person and event | partial unique index on `tickets` |
| One open place in line per person and event | partial unique index on `waitlist_entries` |
| A held seat has a deadline | `CHECK` on `waitlist_entries` |

The sum in the Model section spans three tables, which a `CHECK` cannot express. The
tests cover that one.

## Decision 3: expire holds when someone looks

There is no timer. Each write to an event first expires that event's overdue holds,
inside the same lock, and opening an event page or the tickets page sweeps any others
that are due. A stale hold therefore cannot affect a decision, even if no background job
has ever run.

The gap is the event list. It can show an event as sold out until someone opens one.
`npm run db:expire-holds` closes that gap when run from a scheduler.

## Decision 4: the start time closes everything

Tickets, cancellations and the waitlist close the moment the event starts. A seat freed
after that, or at an event that was taken down, goes back to the counter and is not
offered to the queue, because nobody could use the offer.

Times are stored as instants. All venues are in Toronto, so times are typed and shown in
Toronto time whatever the server or the visitor uses. A time that the clocks skip in
spring is refused rather than guessed.

## How it is tested

- **One case per rule**, with the clock passed in, so the 48-hour limit is checked to the
  millisecond without waiting.
- **Races**: 20 people claiming at once, 20 joining at once, and the deadlock above.
- **A random run**: 12 people and 600 operations, 20 at a time, on three events. After
  every batch the test checks that all seats add up and that nobody waits while a seat is
  free. It is seeded, so a failure can be replayed, and it fails if the run never reached
  the interesting states.
- **Browser and API tests** against a production build. API responses are checked against
  `openapi.json`, so the documentation cannot drift from the code.

## If this had to grow

- **Notifications.** Add an outbox row in the same transaction that marks a place `held`,
  and send from there. Sending mail inside the transaction would keep the event locked
  while waiting on a mail server.
- **A sale where thousands arrive at once.** The lock per event is the limit. A waiting
  room in front of the site, letting people in at a steady rate, protects it without
  changing how seats are handed out.
- **Assigned seats.** One row per seat, claimed with `FOR UPDATE SKIP LOCKED`, in place of
  the counter.
