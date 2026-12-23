import EmptyState from "@/components/EmptyState";

export default function NotFound() {
  return (
    <div className="page">
      <h1 className="sr-only">Page not found</h1>
      <EmptyState
        title="There is nothing here"
        body="The page does not exist, or the event was taken down."
        action={{ href: "/events", label: "See all events" }}
      />
    </div>
  );
}
