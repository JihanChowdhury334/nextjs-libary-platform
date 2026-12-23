import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, hasRole, STAFF_ROLES } from "@/lib/auth";
import { boxOffice } from "@/lib/figures";
import { shortDateTime } from "@/lib/time";

export const metadata = { title: "Box office" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await currentUser();
  if (!user) redirect("/signin?callbackUrl=/admin");
  if (!hasRole(user, STAFF_ROLES)) redirect("/events");

  const { totals, longestQueues } = await boxOffice();
  const figures: [string, number][] = [
    ["Upcoming events", totals.events],
    ["Sold out", totals.soldOut],
    ["Seats", totals.seats],
    ["Seats still free", totals.seatsFree],
    ["Tickets out", totals.tickets],
    ["Seats on hold", totals.held],
    ["People in line", totals.waiting],
  ];

  return (
    <div className="page flex flex-col gap-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="heading-1">Box office</h1>
        <Link href="/events/new" className="btn btn-primary">
          Add an event
        </Link>
      </header>

      <section aria-labelledby="totals" className="flex flex-col gap-4">
        <h2 id="totals" className="heading-2">
          Upcoming events in total
        </h2>
        <dl className="panel grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
          {figures.map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse justify-end">
              <dt className="text-[length:var(--text-small)] text-[var(--color-ink-muted)]">
                {label}
              </dt>
              <dd className="heading-2 tabular-nums">{value.toLocaleString("en-CA")}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="queues" className="flex flex-col gap-4">
        <h2 id="queues" className="heading-2">
          Longest waitlists
        </h2>
        {longestQueues.length === 0 ? (
          <p>Nobody is waiting for a seat.</p>
        ) : (
          <div className="panel overflow-x-auto p-0" tabIndex={0} role="region" aria-labelledby="queues">
            <table className="w-full text-left">
              <thead className="border-b-2 border-[var(--color-ink)] text-[length:var(--text-small)]">
                <tr>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Starts</th>
                  <th className="px-4 py-3 text-right">Capacity</th>
                  <th className="px-4 py-3 text-right">In line</th>
                </tr>
              </thead>
              <tbody>
                {longestQueues.map((event) => (
                  <tr key={event.id} className="border-t border-[var(--color-line)]">
                    <td className="px-4 py-3">
                      <Link href={`/events/${event.id}`} className="link">
                        {event.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{shortDateTime(event.startsAt)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{event.capacity}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{event.waiting}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
