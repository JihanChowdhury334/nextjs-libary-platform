import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { cancelTicket, ticketOf } from "@/lib/tickets";
import { toPositiveInt } from "@/lib/validation";
import { badRequest, fail, notFound, ok, serverError, unauthorized } from "@/lib/api";

type RouteContext = { params: Promise<{ id: string }> };

// Someone else's ticket answers "not found" on both routes, the same as one that
// does not exist, so ids cannot be probed.

/** One of the caller's tickets, with the holder's name. */
export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const ticketId = toPositiveInt((await params).id);
    if (ticketId === null) return badRequest("Ticket id must be a positive integer.");

    const ticket = await ticketOf(user.id, ticketId);
    return ticket ? ok({ ticket }) : notFound("Ticket");
  } catch (error) {
    return serverError("GET /api/tickets/[id]", error);
  }
}

/** Cancel a ticket. The seat goes to the next person in line. */
export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const ticketId = toPositiveInt((await params).id);
    if (ticketId === null) return badRequest("Ticket id must be a positive integer.");

    const result = await cancelTicket(user.id, ticketId);
    if (result.ok) {
      return ok({
        ticketId: result.ticketId,
        eventId: result.eventId,
        seatsFree: result.seatsFree,
      });
    }

    switch (result.reason) {
      case "not_found":
        return notFound("Ticket");
      case "already_cancelled":
        return fail(409, "already_cancelled", "That ticket is already cancelled.");
      case "event_started":
        return fail(409, "event_started", "This event has already started.");
    }
  } catch (error) {
    return serverError("DELETE /api/tickets/[id]", error);
  }
}
