import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { leaveWaitlist } from "@/lib/waitlist";
import { toPositiveInt } from "@/lib/validation";
import { badRequest, fail, notFound, ok, serverError, unauthorized } from "@/lib/api";

type RouteContext = { params: Promise<{ id: string }> };

/** Leave the waitlist, or give up a copy that is being held. */
export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const reservationId = toPositiveInt((await params).id);
    if (reservationId === null) return badRequest("Reservation id must be a positive integer.");

    const result = await leaveWaitlist(user.id, reservationId);
    if (result.ok) return ok({ reservationId: result.reservationId, bookId: result.bookId });

    // As with returns, someone else's reservation looks the same as a missing one.
    return result.reason === "not_found"
      ? notFound("Reservation")
      : fail(409, "already_closed", "That reservation is already closed.");
  } catch (error) {
    return serverError("DELETE /api/reservations/[id]", error);
  }
}
