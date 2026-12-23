import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { joinWaitlist, openEntries } from "@/lib/waitlist";
import { parseEventRef } from "@/lib/validation";
import { badRequest, fail, notFound, ok, readJson, serverError, unauthorized } from "@/lib/api";

/** The caller's open places in line. */
export async function GET() {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();
    return ok({ entries: await openEntries(user.id) });
  } catch (error) {
    return serverError("GET /api/waitlist", error);
  }
}

/** Join the waitlist of a sold-out event. */
export async function POST(request: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const body = await readJson(request);
    if (!body.ok) return body.response;

    const parsed = parseEventRef(body.value);
    if (!parsed.ok) return badRequest("Invalid waitlist request.", parsed.errors);

    const result = await joinWaitlist(user.id, parsed.value.eventId);
    if (result.ok) {
      return ok(
        { entryId: result.entryId, eventId: result.eventId, position: result.position },
        201
      );
    }

    switch (result.reason) {
      case "event_not_found":
        return notFound("Event");
      case "event_started":
        return fail(409, "event_started", "This event has already started.");
      case "seat_available":
        return fail(409, "seat_available", "A seat is free. You can claim it now.");
      case "already_claimed":
        return fail(409, "already_claimed", "You already have a ticket for this event.");
      case "already_waiting":
        return fail(409, "already_waiting", "You are already on the waitlist for this event.");
    }
  } catch (error) {
    return serverError("POST /api/waitlist", error);
  }
}
