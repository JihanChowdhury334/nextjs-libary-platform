import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { eventCategories, events } from "@/db/schema";
import { currentUser, hasRole, STAFF_ROLES } from "@/lib/auth";
import { findEvent, searchEvents } from "@/lib/events";
import { parseEventQuery, parseNewEvent } from "@/lib/validation";
import { badRequest, forbidden, ok, readJson, serverError, unauthorized } from "@/lib/api";

/** Upcoming events, soonest first. */
export async function GET(request: NextRequest) {
  try {
    return ok(await searchEvents(parseEventQuery(new URL(request.url).searchParams)));
  } catch (error) {
    return serverError("GET /api/events", error);
  }
}

/** Add an event. Staff only: the page hides the form, but this check is the one that counts. */
export async function POST(request: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) return unauthorized();
    if (!hasRole(user, STAFF_ROLES)) return forbidden();

    const body = await readJson(request);
    if (!body.ok) return body.response;

    const parsed = parseNewEvent(body.value);
    if (!parsed.ok) return badRequest("Invalid event details.", parsed.errors);
    const input = parsed.value;

    if (input.categoryId !== null) {
      const [category] = await db
        .select({ id: eventCategories.id })
        .from(eventCategories)
        .where(eq(eventCategories.id, input.categoryId))
        .limit(1);
      if (!category) {
        return badRequest("Invalid event details.", { categoryId: "No such category." });
      }
    }

    // Every seat starts free. seatsFree is derived and never taken from the
    // client, so it cannot be set above the capacity.
    const [created] = await db
      .insert(events)
      .values({ ...input, seatsFree: input.capacity, organizerId: user.id })
      .returning({ id: events.id });

    return ok({ event: await findEvent(created.id) }, 201);
  } catch (error) {
    return serverError("POST /api/events", error);
  }
}
