import Link from "next/link";
import SeatCount from "@/components/SeatCount";
import TicketStub from "@/components/TicketStub";
import type { EventSummary } from "@/lib/events";
import { shortDateTime } from "@/lib/time";

/** One event in a list. */
export default function EventTicket({ event }: { event: EventSummary }) {
  return (
    <li className="ticket">
      <TicketStub startsAt={event.startsAt} />
      <div className="ticket-body">
        <div className="min-w-0">
          <h3 className="heading-3 break-words">
            <Link href={`/events/${event.id}`} className="hover:underline">
              {event.title}
            </Link>
          </h3>
          <p className="mt-1 text-[length:var(--text-small)] text-[var(--color-ink-muted)]">
            {event.host}
          </p>
          <p className="text-[length:var(--text-small)] text-[var(--color-ink-muted)]">
            <time dateTime={event.startsAt.toISOString()}>{shortDateTime(event.startsAt)}</time>,{" "}
            {event.venue}
          </p>
        </div>
        <div className="shrink-0 sm:text-right">
          <SeatCount seatsFree={event.seatsFree} />
          {event.categoryName && (
            <p className="text-[length:var(--text-micro)] text-[var(--color-ink-subtle)]">
              {event.categoryName}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}
