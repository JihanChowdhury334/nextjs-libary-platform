import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { leaveWaitlist } from "@/lib/waitlist";
import { toPositiveInt } from "@/lib/validation";
import { badRequest, fail, notFound, ok, serverError, unauthorized } from "@/lib/api";

type RouteContext = { params: Promise<{ id: string }> };

/** Leave the waitlist, or give up a held seat, which goes to the next in line. */
export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const entryId = toPositiveInt((await params).id);
    if (entryId === null) return badRequest("Waitlist entry id must be a positive integer.");

    const result = await leaveWaitlist(user.id, entryId);
    if (result.ok) return ok({ entryId: result.entryId, eventId: result.eventId });

    return result.reason === "not_found"
      ? notFound("Waitlist entry")
      : fail(409, "already_closed", "That place in line is already closed.");
  } catch (error) {
    return serverError("DELETE /api/waitlist/[id]", error);
  }
}
