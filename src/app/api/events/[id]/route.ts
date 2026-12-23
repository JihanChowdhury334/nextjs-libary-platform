import { NextRequest } from "next/server";
import { findEvent } from "@/lib/events";
import { toPositiveInt } from "@/lib/validation";
import { badRequest, notFound, ok, serverError } from "@/lib/api";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const eventId = toPositiveInt((await params).id);
    if (eventId === null) return badRequest("Event id must be a positive integer.");

    const event = await findEvent(eventId);
    return event ? ok({ event }) : notFound("Event");
  } catch (error) {
    return serverError("GET /api/events/[id]", error);
  }
}
