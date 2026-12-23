import { dayOfMonth, monthShort, weekdayShort } from "@/lib/time";

/** The date end of a ticket. Decorative: the full date is always in the text beside it. */
export default function TicketStub({ startsAt, used = false }: { startsAt: Date; used?: boolean }) {
  return (
    <div className={used ? "ticket-stub ticket-stub-used" : "ticket-stub"} aria-hidden="true">
      <span>{weekdayShort(startsAt)}</span>
      <span className="ticket-day">{dayOfMonth(startsAt)}</span>
      <span>{monthShort(startsAt)}</span>
    </div>
  );
}
