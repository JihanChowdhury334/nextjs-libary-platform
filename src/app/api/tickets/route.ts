import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { claimTicket, ticketsOf } from "@/lib/tickets";
import { parseEventRef } from "@/lib/validation";
import { badRequest, fail, notFound, ok, readJson, serverError, unauthorized } from "@/lib/api";

/** The caller's own tickets. */
export async function GET() {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();
    return ok({ tickets: await ticketsOf(user.id) });
  } catch (error) {
    return serverError("GET /api/tickets", error);
  }
}

/** Claim a ticket. */
export async function POST(request: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const body = await readJson(request);
    if (!body.ok) return body.response;

    const parsed = parseEventRef(body.value);
    if (!parsed.ok) return badRequest("Invalid ticket request.", parsed.errors);

    const result = await claimTicket(user.id, parsed.value.eventId);
    if (result.ok) {
      return ok(
        {
          ticketId: result.ticketId,
          eventId: result.eventId,
          seatsFree: result.seatsFree,
          fromHold: result.fromHold,
        },
        201
      );
    }

    // 409: the request is well-formed, the state of the event forbids it.
    switch (result.reason) {
      case "event_not_found":
        return notFound("Event");
      case "event_started":
        return fail(409, "event_started", "This event has already started.");
      case "sold_out":
        return fail(409, "sold_out", "This event is sold out. You can join the waitlist.");
      case "already_claimed":
        return fail(409, "already_claimed", "You already have a ticket for this event.");
    }
  } catch (error) {
    return serverError("POST /api/tickets", error);
  }
}
