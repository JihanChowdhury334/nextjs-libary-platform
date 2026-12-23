import Link from "next/link";
import EventTicket from "@/components/EventTicket";
import { nearlySoldOut, searchEvents } from "@/lib/events";
import { HOLD_HOURS } from "@/lib/waitlist";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [soon, scarce] = await Promise.all([
    searchEvents({ search: "", categoryId: null, page: 1, limit: 4 }),
    nearlySoldOut(4),
  ]);

  return (
    <div className="page flex flex-col gap-14">
      <section className="flex flex-col items-start gap-6">
        <h1 className="heading-display max-w-3xl">
          Get a seat, or the next one that frees up.
        </h1>
        <p className="text-lead max-w-2xl">
          Every event here has a fixed number of seats, one per person. When an event sells
          out, join the waitlist. If someone cancels, their seat is held for the first person
          in line for {HOLD_HOURS} hours.
        </p>
        <Link href="/events" className="btn btn-primary">
          See all events
        </Link>
      </section>

      {scarce.length > 0 && (
        <EventList id="scarce" title="Few seats left" events={scarce} />
      )}
      {soon.events.length > 0 && <EventList id="soon" title="Coming up" events={soon.events} />}
    </div>
  );
}

function EventList({
  id,
  title,
  events,
}: {
  id: string;
  title: string;
  events: React.ComponentProps<typeof EventTicket>["event"][];
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="heading-2">
        {title}
      </h2>
      <ul className="grid gap-3">
        {events.map((event) => (
          <EventTicket key={event.id} event={event} />
        ))}
      </ul>
    </section>
  );
}
