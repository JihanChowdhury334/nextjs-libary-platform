import { redirect } from "next/navigation";
import NewEventForm from "@/components/NewEventForm";
import { currentUser, hasRole, STAFF_ROLES } from "@/lib/auth";
import { allCategories } from "@/lib/events";

export const metadata = { title: "Add an event" };
export const dynamic = "force-dynamic";

export default async function NewEventPage() {
  // Gate the page on the server. The API route checks the same thing again; this
  // one only decides what to render.
  const user = await currentUser();
  if (!user) redirect("/signin?callbackUrl=/events/new");
  if (!hasRole(user, STAFF_ROLES)) redirect("/events");

  return (
    <div className="page flex max-w-3xl flex-col gap-6">
      <h1 className="heading-1">Add an event</h1>
      <NewEventForm categories={await allCategories()} />
    </div>
  );
}
