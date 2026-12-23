import EmptyState from "@/components/EmptyState";
import EventSearchForm from "@/components/EventSearchForm";
import EventTicket from "@/components/EventTicket";
import Pagination from "@/components/Pagination";
import { allCategories, searchEvents } from "@/lib/events";
import { parseEventQuery } from "@/lib/validation";

export const metadata = { title: "Events" };

// Rendered per request: the page shows live seat counts, and the filters live in
// the query string.
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function EventsPage({ searchParams }: Props) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  const query = parseEventQuery(params);
  const [categories, result] = await Promise.all([allCategories(), searchEvents(query)]);
  const filtered = query.search !== "" || query.categoryId !== null;
  const first = (query.page - 1) * query.limit + 1;

  return (
    <div className="page flex flex-col gap-6">
      <h1 className="heading-1">Upcoming events</h1>
      <EventSearchForm categories={categories} />

      <p className="text-[var(--color-ink-muted)]" role="status">
        {result.events.length > 0 &&
          `${first.toLocaleString("en-CA")} to ${(first + result.events.length - 1).toLocaleString("en-CA")} of ${result.total.toLocaleString("en-CA")}, soonest first`}
      </p>

      {result.events.length > 0 ? (
        <ul className="grid gap-3">
          {result.events.map((event) => (
            <EventTicket key={event.id} event={event} />
          ))}
        </ul>
      ) : filtered || query.page > 1 ? (
        <EmptyState
          title="Nothing matches"
          body="Try a shorter search, or look in every category."
          action={{ href: "/events", label: "Show all events" }}
        />
      ) : (
        <EmptyState
          title="No events yet"
          body="Events appear here as soon as an organizer adds one."
        />
      )}

      <Pagination page={result.page} totalPages={result.totalPages} params={params} />
    </div>
  );
}
