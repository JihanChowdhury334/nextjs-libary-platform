import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { joinWaitlist, openReservations } from "@/lib/waitlist";
import { parseBorrow } from "@/lib/validation";
import { badRequest, fail, notFound, ok, readJson, serverError, unauthorized } from "@/lib/api";

/** The caller's own open reservations. */
export async function GET() {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();
    return ok({ reservations: await openReservations(user.id) });
  } catch (error) {
    return serverError("GET /api/reservations", error);
  }
}

/** Join the waitlist for a title that has no copy on the shelf. */
export async function POST(request: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();

    const body = await readJson(request);
    if (!body.ok) return body.response;

    // Same shape as a borrow: { bookId }.
    const parsed = parseBorrow(body.value);
    if (!parsed.ok) return badRequest("Invalid waitlist request.", parsed.errors);

    const result = await joinWaitlist(user.id, parsed.value.bookId);
    if (result.ok) {
      return ok(
        {
          reservationId: result.reservationId,
          bookId: result.bookId,
          position: result.position,
        },
        201
      );
    }

    switch (result.reason) {
      case "book_not_found":
        return notFound("Book");
      case "copy_available":
        return fail(409, "copy_available", "A copy is on the shelf. You can borrow it now.");
      case "already_borrowed":
        return fail(409, "already_borrowed", "You already have this book on loan.");
      case "already_waiting":
        return fail(409, "already_waiting", "You are already on the waitlist for this book.");
    }
  } catch (error) {
    return serverError("POST /api/reservations", error);
  }
}
