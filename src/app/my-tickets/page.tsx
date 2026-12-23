import Link from "next/link";
import { redirect } from "next/navigation";
import ActionButton from "@/components/ActionButton";
import EmptyState from "@/components/EmptyState";
import TicketStub from "@/components/TicketStub";
import { currentUser } from "@/lib/auth";
import { ticketsOf } from "@/lib/tickets";
import { shortDateTime } from "@/lib/time";
import { openEntries, type WaitlistEntry } from "@/lib/waitlist";

export const metadata = { title: "My tickets" };
export const dynamic = "force-dynamic";

type Ticket = Awaited<ReturnType<typeof ticketsOf>>[number];

export default async function MyTicketsPage() {
  const user = await currentUser();
  if (!user) redirect("/signin?callbackUrl=/my-tickets");

  const now = new Date();
  const [tickets, entries] = await Promise.all([ticketsOf(user.id), openEntries(user.id, now)]);
  const isUpcoming = (t: Ticket) => t.status === "active" && t.startsAt > now;
  const upcoming = tickets
    .filter(isUpcoming)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const earlier = tickets.filter((t) => !isUpcoming(t));

  return (
    <div className="page flex flex-col gap-10">
      <h1 className="heading-1">My tickets</h1>

      {tickets.length === 0 && entries.length === 0 && (
        <EmptyState
          title="No tickets yet"
          body="Tickets you claim and waitlists you join show up here."
          action={{ href: "/events", label: "Find an event" }}
        />
      )}

      <Section title="Waitlist" items={entries}>
        {(entry) => <EntryCard key={entry.id} entry={entry} />}
      </Section>

      <Section title="Upcoming" items={upcoming}>
        {(ticket) => (
          <Card key={ticket.id} {...ticket} note={`Ticket no. ${ticket.id}`}>
            <ActionButton
              label="Cancel ticket"
              description={`for ${ticket.eventTitle}`}
              pendingLabel="Cancelling…"
              request={{ delete: `/api/tickets/${ticket.id}` }}
              confirm={{ label: "Yes, cancel it", dismiss: "Keep my ticket" }}
              className="btn btn-secondary"
            />
          </Card>
        )}
      </Section>

      <Section title="Past and cancelled" items={earlier}>
        {(ticket) => (
          <Card
            key={ticket.id}
            {...ticket}
            used
            note={
              ticket.cancelledAt ? `Cancelled ${shortDateTime(ticket.cancelledAt)}` : "Event over"
            }
          />
        )}
      </Section>
    </div>
  );
}

function Section<T>({
  title,
  items,
  children,
}: {
  title: string;
  items: T[];
  children: (item: T) => React.ReactNode;
}) {
  if (items.length === 0) return null;
  const id = title.toLowerCase().replaceAll(" ", "-");
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="heading-2">
        {title}
      </h2>
      <ul aria-labelledby={id} className="grid gap-3">
        {items.map(children)}
      </ul>
    </section>
  );
}

function Card({
  eventId,
  eventTitle,
  venue,
  startsAt,
  note,
  used = false,
  children,
}: Pick<Ticket, "eventId" | "eventTitle" | "venue" | "startsAt"> & {
  note: string;
  used?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <li className="ticket">
      <TicketStub startsAt={startsAt} used={used} />
      <div className="ticket-body">
        <div className="min-w-0">
          <h3 className="heading-3 break-words">
            <Link href={`/events/${eventId}`} className="hover:underline">
              {eventTitle}
            </Link>
          </h3>
          <p className="mt-1 text-[length:var(--text-small)] text-[var(--color-ink-muted)]">
            <time dateTime={startsAt.toISOString()}>{shortDateTime(startsAt)}</time>, {venue}
          </p>
          <p className="mt-1 text-[length:var(--text-small)] font-semibold">{note}</p>
        </div>
        {children && <div className="flex shrink-0 flex-col sm:w-44">{children}</div>}
      </div>
    </li>
  );
}

function EntryCard({ entry }: { entry: WaitlistEntry }) {
  const held = entry.holdExpiresAt !== null && entry.status === "held";
  return (
    <Card
      {...entry}
      used={!held}
      note={
        held
          ? `A seat is held for you until ${shortDateTime(entry.holdExpiresAt!)}`
          : `Number ${entry.position} in line`
      }
    >
      {held && (
        <ActionButton
          label="Claim ticket"
          description={`for ${entry.eventTitle}`}
          pendingLabel="Claiming…"
          request={{ post: "/api/tickets", body: { eventId: entry.eventId } }}
        />
      )}
      <ActionButton
        label={held ? "Give up this seat" : "Leave the waitlist"}
        description={`for ${entry.eventTitle}`}
        pendingLabel={held ? "Giving up…" : "Leaving…"}
        request={{ delete: `/api/waitlist/${entry.id}` }}
        className="btn btn-secondary"
      />
    </Card>
  );
}
