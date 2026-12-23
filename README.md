# Front Row: tickets for events with limited seats

An event has a fixed number of seats, and two people can reach for the last one at
the same instant. Front Row is a ticketing app built around that moment. One of
them gets the seat, the other is told it is sold out and can join a waitlist. When
someone cancels, their seat is held for the first person in line for 48 hours, then
offered to the next.

Built with Next.js 15 (App Router), React 19, TypeScript, PostgreSQL 16, Drizzle ORM,
NextAuth and Playwright.

- **[Design notes](docs/DESIGN.md)**: who gets the seat, the locking, and what was rejected
- **[API description](public/openapi.json)**: OpenAPI 3.1, checked against the running app in CI

![My tickets, with a seat on hold from the waitlist, a place in line and two tickets](screenshots/my-tickets.png)

The project began in October 2025 as a library lending app, where the scarce thing
was a copy of a book. It was redesigned in December 2026 as event ticketing. The
locking and the waitlist rules carried over; the pages, the tables and the API are new.

The events, hosts, venues and people in the screenshots are made-up sample data. No
payments are taken.

## What must always be true

| Rule | Enforced by |
|---|---|
| Free seats stay between 0 and the event's capacity | `CHECK` constraints `events_seats_free_non_negative` and `events_seats_free_lte_capacity` |
| One active ticket per person and event | Partial unique index `tickets_one_active_per_account_event` |
| A ticket is `cancelled` exactly when it has a cancellation time | `CHECK` constraint `tickets_cancelled_at_matches_status` |
| One open place in line per person and event | Partial unique index `waitlist_one_open_per_account_event` |
| A held seat has a deadline | `CHECK` constraint `waitlist_hold_has_deadline` |
| Capacity = free seats + active tickets + held seats | Transactions in `tickets.ts` and `waitlist.ts`, tested with random concurrent operations |

All but the last are in the schema, so a future admin screen or a bug in a new route
cannot break them. Postgres refuses the write.

## How a seat is claimed

The naive way reads the number of free seats, checks it, and writes back one less.
Twenty requests can all read the same 1.

Here the check and the change are one statement:

```sql
UPDATE events SET seats_free = seats_free - 1
 WHERE id = $1 AND seats_free > 0
RETURNING id;
```

Zero rows back means sold out. The ticket is inserted in the same transaction. If the
person already has one, the unique index rejects the insert and the rollback returns
the seat.

Before that, the transaction locks the event's row. The conditional update alone would
do if the counter were the only state, but a free seat may be promised to someone on
the waitlist, so the decision covers two tables. Cancelling, joining, leaving and
expiring a hold all take the same lock first, which also means no two of them can
deadlock. [docs/DESIGN.md](docs/DESIGN.md) has the reasoning and the alternatives.

Cancelling is safe to repeat. The status change only matches an active ticket, so a
double click or a retried request frees one seat, not two.

## Tests

```bash
npm test              # 41 tests against a real Postgres database
npm run test:e2e      # 10 browser and HTTP tests against a production build
```

| Test | What it checks |
|---|---|
| 20 people race for 1 seat, and for 5 | Exactly that many get in, the rest are told `sold_out`, and a second connection reading during the burst never sees a count out of range |
| One person clicks 20 times at once | One ticket, one seat used |
| 20 cancellations of one ticket at once | One seat freed |
| 600 random claims, joins, cancellations and leaves by 12 people, 20 at a time | After every batch all seats add up, and nobody waits while a seat is free |
| One person cancels and re-claims, 50 rounds | No deadlock |
| Waitlist rules | A hold ends after 48 hours to the millisecond, passes to the next in line, and never outlasts the event |
| Writes sent straight to Postgres | A second active ticket and an impossible seat count are refused by name |
| Three people in three browsers | The cancelled seat goes to the person waiting, and a newcomer cannot take it |
| Every API route | The answer has the shape `openapi.json` promises |

## Search speed

Filtering, sorting and paging happen in Postgres. `npm run db:benchmark` takes the exact
statements the site sends and times them with and without the two listing indexes, on
the 5,000 sample events. Medians of 200 runs on PostgreSQL 16:

| First page of 12, soonest first | Without | With | |
|---|---|---|---|
| Search for "Jazz" (157 matches) | 11.1 ms | 2.5 ms | 4.5x faster |
| One category (628 matches) | 1.8 ms | 0.7 ms | 2.6x faster |

The indexes end with the sort order, so Postgres reads events soonest first and stops
once it has 12, instead of testing every row and sorting. The milliseconds depend on the
machine. Over three rounds the search came out 4.5 to 5.4 times faster and the category
2.4 to 3.5 times.

The indexes do not help the count that sizes the pager for a search. It has to test
every row either way.

## Where things are

```
src/app/          pages, and route handlers under api/
src/components/   the ticket, the forms, and ActionButton for every seat change
src/db/schema.ts  tables, constraints and indexes
src/lib/
  tickets.ts      claim and cancel
  waitlist.ts     join, leave, hold a seat, expire a hold
  events.ts       the listing queries, shared with the benchmark
  time.ts         Toronto time in and out
  validation.ts   a parser for every API input
drizzle/          the migration
tests/, e2e/      database tests, browser and HTTP tests
```

Route handlers check who is asking, parse the input and map a result to a status code.
The transactions are plain functions, so the tests call the same code a request does.

`events.seats_free` could be worked out by counting tickets and holds. It is stored so
that a page of events stays a cheap read, and the constraints keep it honest.

## Security

- Every route that changes something checks the session and the role on the server.
  Adding an event needs an `organizer` or `admin`. Signing up always gives `attendee`.
- Someone else's ticket or place in line answers `not_found`, so ids cannot be probed.
- Errors are logged and answered with a plain 500. No SQL reaches the client.
- Passwords are hashed with bcrypt. A wrong email and a wrong password take the same
  time and give the same message.
- `?callbackUrl=` is honoured only for paths on this site.

## Setup

You need Node 22 or later and PostgreSQL 16 or later.

```bash
npm install
cp .env.example .env   # set DATABASE_URL and NEXTAUTH_SECRET
npm run db:migrate
npm run db:seed        # 5,000 sample events
npm run dev
```

On a local database the sample accounts `admin@`, `organizer@` and
`attendee@frontrow.example` have the password `password123`.

The tests and the seed script empty the ticketing tables, so point `DATABASE_URL` at a
database you can throw away.

**Deploying.** Create a new database, then run the migration and the seed on it from your
machine:

```bash
export DATABASE_URL="postgresql://..."
npm run db:migrate
SEED_PASSWORD="a long password of your own" npm run db:seed
```

Then set `DATABASE_URL` in the host's settings and deploy. The seed script asks for
`SEED_PASSWORD` on any database that is not local, and stops if there are accounts in it
already. On Vercel a production build stops when the ticketing tables are missing, so
the previous version stays live.

| Script | What it does |
|---|---|
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm run db:generate` | Write a migration from `src/db/schema.ts` |
| `npm run db:benchmark` | The timings above |
| `npm run db:expire-holds` | Pass on held seats nobody claimed. Safe to run on a schedule |

## Screenshots

| | |
|---|---|
| ![Home page](screenshots/home.png) | ![Searching for jazz](screenshots/events.png) |
| ![A sold-out event with a waitlist](screenshots/event.png) | ![The organizers' box office](screenshots/box-office.png) |

## Not built

- Payments, seat maps and ticket scanning. A ticket is any seat at an event.
- Notifications. The site shows a held seat; nothing is emailed.
- Editing or taking down an event, and changing someone's role. Both are done in the
  database.
- Rate limiting on sign-in and sign-up.

## License

MIT. See [LICENSE](LICENSE). Built by [Jihan Chowdhury](https://github.com/JihanChowdhury334).
