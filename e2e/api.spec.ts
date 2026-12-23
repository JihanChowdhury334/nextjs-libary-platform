import { expect, test, type APIRequestContext } from "@playwright/test";
import { expectDocumented, seedBoxOffice, signInViaApi } from "./fixtures";

let scarceId: number;
let plentifulId: number;

test.beforeEach(async () => {
  ({ scarceId, plentifulId } = await seedBoxOffice());
});

test("the whole ticket and waitlist cycle matches the documented API", async ({ playwright, baseURL }) => {
  const sessions: APIRequestContext[] = [];
  const as = async (name: string) => {
    const context = await playwright.request.newContext({ baseURL });
    sessions.push(context);
    await signInViaApi(context, name);
    return context;
  };
  const [ana, ben] = [await as("Ana"), await as("Ben")];
  const data = { eventId: scarceId };

  const claimed = await expectDocumented(
    await ana.post("/api/tickets", { data }), "POST /api/tickets", 201);
  const refused = await expectDocumented(
    await ben.post("/api/tickets", { data }), "POST /api/tickets", 409);
  expect(refused.error.code).toBe("sold_out");

  const place = await expectDocumented(
    await ben.post("/api/waitlist", { data }), "POST /api/waitlist", 201);
  expect(place.data.position).toBe(1);

  const ticket = `/api/tickets/${claimed.data.ticketId}`;
  const shown = await expectDocumented(await ana.get(ticket), "GET /api/tickets/{id}", 200);
  expect(shown.data.ticket.holder).toBe("Ana");
  await expectDocumented(await ben.get(ticket), "GET /api/tickets/{id}", 404);
  await expectDocumented(await ben.delete(ticket), "DELETE /api/tickets/{id}", 404);
  const cancelled = await expectDocumented(await ana.delete(ticket), "DELETE /api/tickets/{id}", 200);
  expect(cancelled.data.seatsFree, "the seat went to Ben, not back on sale").toBe(0);
  await expectDocumented(await ana.delete(ticket), "DELETE /api/tickets/{id}", 409);

  const mine = await expectDocumented(await ben.get("/api/waitlist"), "GET /api/waitlist", 200);
  expect(mine.data.entries[0].status).toBe("held");
  const entry = `/api/waitlist/${place.data.entryId}`;
  await expectDocumented(await ana.delete(entry), "DELETE /api/waitlist/{id}", 404);

  const fromHold = await expectDocumented(
    await ben.post("/api/tickets", { data }), "POST /api/tickets", 201);
  expect(fromHold.data.fromHold).toBe(true);
  await expectDocumented(await ben.delete(entry), "DELETE /api/waitlist/{id}", 409);
  await expectDocumented(await ana.get("/api/tickets"), "GET /api/tickets", 200);

  await Promise.all(sessions.map((s) => s.dispose()));
});

test("events and accounts match the documented API", async ({ request }) => {
  const found = await expectDocumented(await request.get("/api/events?search=room"), "GET /api/events", 200);
  expect(found.data.events.map((e: { id: number }) => e.id)).toEqual([plentifulId]);
  await expectDocumented(await request.get(`/api/events/${scarceId}`), "GET /api/events/{id}", 200);
  await expectDocumented(await request.get("/api/events/999999"), "GET /api/events/{id}", 404);
  await expectDocumented(await request.get("/api/events/nope"), "GET /api/events/{id}", 400);
  await expectDocumented(await request.get("/api/categories"), "GET /api/categories", 200);

  const account = { name: "Dee", email: "dee@test.local", password: "long-enough", role: "admin" };
  await expectDocumented(await request.post("/api/signup", { data: account }), "POST /api/signup", 201);
  await expectDocumented(await request.post("/api/signup", { data: account }), "POST /api/signup", 409);
  await expectDocumented(await request.post("/api/signup", { data: {} }), "POST /api/signup", 400);
});

test("only staff can add an event, and nothing personal is public", async ({ request }) => {
  const data = { title: "New", host: "N. Host", venue: "Hall", startsAt: "2099-06-01T19:30", capacity: 2 };
  for (const path of ["/api/tickets", "/api/waitlist"]) {
    await expectDocumented(await request.get(path), `GET ${path}`, 401);
  }
  await expectDocumented(await request.post("/api/events", { data }), "POST /api/events", 401);
  await signInViaApi(request, "Ana");
  await expectDocumented(await request.post("/api/events", { data }), "POST /api/events", 403);
  await signInViaApi(request, "Org");
  await expectDocumented(
    await request.post("/api/events", { data: { ...data, startsAt: "2020-06-01T19:30" } }), "POST /api/events", 400);
  const added = await expectDocumented(await request.post("/api/events", { data }), "POST /api/events", 201);
  expect(added.data.event).toMatchObject({ seatsFree: 2, startsAt: "2099-06-01T23:30:00.000Z" });
});
