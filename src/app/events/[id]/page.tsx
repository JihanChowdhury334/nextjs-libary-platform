import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import ActionButton from "@/components/ActionButton";
import SeatCount from "@/components/SeatCount";
import TicketStub from "@/components/TicketStub";
import { currentUser } from "@/lib/auth";
import { findEvent, type EventSummary } from "@/lib/events";
import { activeTicketId } from "@/lib/tickets";
import { clock, longDate, shortDateTime } from "@/lib/time";
import { toPositiveInt } from "@/lib/validation";
import { HOLD_HOURS, openEntries, queueLength, sweepExpiredHolds } from "@/lib/waitlist";

// Keep this page free of a loading.tsx or <Suspense> around the buttons. When
// someone joined the waitlist while such a boundary was still being revealed, the
// refreshed page was sometimes dropped and the old one stayed on screen.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

/** Loaded once per request, for both the title and the page. */
const loadEvent = cache(async (id: string) => {
  const eventId = toPositiveInt(id);
  if (eventId === null) return null;
  // Before reading the count, so that a hold that has run out shows as free.
  await sweepExpiredHolds();
  return findEvent(eventId);
});

export async function generateMetadata({ params }: Props) {
  const event = await loadEvent((await params).id);
  return { title: event?.title ?? "Event not found" };
}

export default async function EventPage({ params }: Props) {
  const event = await loadEvent((await params).id);
  if (!event) notFound();
  const started = event.startsAt <= new Date();

  return (
    <div className="page flex flex-col gap-6">
      <Link href="/events" className="link self-start">
        All events
      </Link>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <article className="ticket">
          <TicketStub startsAt={event.startsAt} used={started} />
          <div className="flex min-w-0 flex-col gap-6 p-5 sm:p-8">
            <div>
              <h1 className="heading-1 break-words">{event.title}</h1>
              <p className="text-lead mt-2">{event.host}</p>
            </div>
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
              <Fact label="When">
                <time dateTime={event.startsAt.toISOString()}>
                  {longDate(event.startsAt)},{" "}
                  <span className="whitespace-nowrap">{clock(event.startsAt)}</span>
                </time>
              </Fact>
              <Fact label="Where">{event.venue}</Fact>
              {event.categoryName && <Fact label="Category">{event.categoryName}</Fact>}
              <Fact label="Capacity">{event.capacity.toLocaleString("en-CA")} seats</Fact>
            </dl>
            {event.description && (
              <p className="max-w-prose whitespace-pre-line leading-relaxed">{event.description}</p>
            )}
          </div>
        </article>

        <aside className="panel" aria-label="Tickets">
          {started ? (
            <p>This event has started, so tickets are closed.</p>
          ) : (
            <Seats event={event} />
          )}
        </aside>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[length:var(--text-micro)] text-[var(--color-ink-subtle)]">{label}</dt>
      <dd className="font-semibold break-words">{children}</dd>
    </div>
  );
}

/** What this visitor can do about a seat right now. */
async function Seats({ event }: { event: EventSummary }) {
  const user = await currentUser();
  const [waiting, entries, ticketId] = await Promise.all([
    queueLength(event.id),
    user ? openEntries(user.id) : [],
    user ? activeTicketId(user.id, event.id) : null,
  ]);
  const entry = entries.find((e) => e.eventId === event.id);
  const holdUntil = entry?.status === "held" ? entry.holdExpiresAt : null;

  const claim = (
    <ActionButton
      label="Claim ticket"
      pendingLabel="Claiming…"
      request={{ post: "/api/tickets", body: { eventId: event.id } }}
    />
  );

  let message: string | null = null;
  let actions: React.ReactNode;
  if (!user) {
    message =
      event.seatsFree === 0 && waiting > 0
        ? `${waiting} ${waiting === 1 ? "person is" : "people are"} on the waitlist.`
        : null;
    actions = (
      <Link href={`/signin?callbackUrl=/events/${event.id}`} className="btn btn-primary">
        {event.seatsFree > 0 ? "Sign in to claim a ticket" : "Sign in to join the waitlist"}
      </Link>
    );
  } else if (ticketId !== null) {
    message = "You have a ticket for this event.";
    actions = (
      <Link href="/my-tickets" className="btn btn-secondary">
        Go to my tickets
      </Link>
    );
  } else if (holdUntil) {
    message = `A seat is held for you until ${shortDateTime(holdUntil)}.`;
    actions = (
      <>
        {claim}
        <LeaveButton entryId={entry!.id} held />
      </>
    );
  } else if (entry) {
    message = `You are number ${entry.position} of ${waiting} in line.`;
    actions = <LeaveButton entryId={entry.id} />;
  } else if (event.seatsFree > 0) {
    actions = claim;
  } else {
    message =
      waiting === 0
        ? "You would be first in line."
        : `${waiting} ${waiting === 1 ? "person is" : "people are"} on the waitlist.`;
    actions = (
      <ActionButton
        label="Join the waitlist"
        pendingLabel="Joining…"
        request={{ post: "/api/waitlist", body: { eventId: event.id } }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="text-[length:var(--text-h2)]">
        <SeatCount seatsFree={event.seatsFree} />
      </div>
      {/* Always present, so that a change of text after a click is read out. */}
      <p role="status" className="font-semibold empty:hidden">
        {message}
      </p>
      <div className="flex flex-col">{actions}</div>
      <p className="field-hint">
        {event.seatsFree > 0
          ? "One ticket per person. You can cancel until the event starts."
          : `When a seat frees up it is held for the first person in line for ${HOLD_HOURS} hours, or until the event starts.`}
      </p>
    </div>
  );
}

function LeaveButton({ entryId, held = false }: { entryId: number; held?: boolean }) {
  return (
    <ActionButton
      label={held ? "Give up this seat" : "Leave the waitlist"}
      pendingLabel={held ? "Giving up…" : "Leaving…"}
      request={{ delete: `/api/waitlist/${entryId}` }}
      className="btn btn-secondary"
    />
  );
}
