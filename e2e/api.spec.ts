import { expect, test, type APIRequestContext } from "@playwright/test";
import { expectDocumented, seedLibrary, signInViaApi } from "./fixtures";

let scarceId: number;
let plentifulId: number;

test.beforeEach(async () => {
  ({ scarceId, plentifulId } = await seedLibrary());
});

test("the whole loan and waitlist cycle matches the documented API", async ({ playwright, baseURL }) => {
  const sessions: APIRequestContext[] = [];
  const as = async (name: string) => {
    const context = await playwright.request.newContext({ baseURL });
    sessions.push(context);
    await signInViaApi(context, name);
    return context;
  };
  const [ana, ben] = [await as("Ana"), await as("Ben")];

  const loan = await expectDocumented(
    await ana.post("/api/borrow", { data: { bookId: scarceId } }), "POST /api/borrow", 201);
  const refused = await expectDocumented(
    await ben.post("/api/borrow", { data: { bookId: scarceId } }), "POST /api/borrow", 409);
  expect(refused.error.code).toBe("unavailable");

  const place = await expectDocumented(
    await ben.post("/api/reservations", { data: { bookId: scarceId } }), "POST /api/reservations", 201);
  expect(place.data.position).toBe(1);

  const { borrowingId } = loan.data;
  await expectDocumented(await ana.get(`/api/receipt?id=${borrowingId}`), "GET /api/receipt", 200);
  await expectDocumented(await ben.get(`/api/receipt?id=${borrowingId}`), "GET /api/receipt", 404);
  await expectDocumented(await ben.post("/api/return", { data: { borrowingId } }), "POST /api/return", 404);
  await expectDocumented(await ana.post("/api/return", { data: { borrowingId } }), "POST /api/return", 200);
  await expectDocumented(await ana.post("/api/return", { data: { borrowingId } }), "POST /api/return", 409);

  const mine = await expectDocumented(await ben.get("/api/reservations"), "GET /api/reservations", 200);
  expect(mine.data.reservations[0].status).toBe("ready");
  const other = `/api/reservations/${place.data.reservationId}`;
  await expectDocumented(await ana.delete(other), "DELETE /api/reservations/{id}", 404);

  const collected = await expectDocumented(
    await ben.post("/api/borrow", { data: { bookId: scarceId } }), "POST /api/borrow", 201);
  expect(collected.data.fromHold).toBe(true);
  await expectDocumented(await ben.delete(other), "DELETE /api/reservations/{id}", 409);
  await expectDocumented(await ben.get("/api/my-books"), "GET /api/my-books", 200);

  await Promise.all(sessions.map((s) => s.dispose()));
});

test("the catalogue and accounts match the documented API", async ({ request }) => {
  const found = await expectDocumented(await request.get("/api/books?search=plenty"), "GET /api/books", 200);
  expect(found.data.books.map((b: { id: number }) => b.id)).toEqual([plentifulId]);
  await expectDocumented(await request.get(`/api/books/${scarceId}`), "GET /api/books/{id}", 200);
  await expectDocumented(await request.get("/api/books/999999"), "GET /api/books/{id}", 404);
  await expectDocumented(await request.get("/api/books/nope"), "GET /api/books/{id}", 400);
  await expectDocumented(await request.get("/api/categories"), "GET /api/categories", 200);

  const account = { name: "Dee", email: "dee@test.local", password: "long-enough", role: "admin" };
  await expectDocumented(await request.post("/api/signup", { data: account }), "POST /api/signup", 201);
  await expectDocumented(await request.post("/api/signup", { data: account }), "POST /api/signup", 409);
  await expectDocumented(await request.post("/api/signup", { data: {} }), "POST /api/signup", 400);
});

test("only staff can add a title, and nothing personal is public", async ({ request }) => {
  const data = { title: "New", author: "N. Author", totalCopies: 2 };
  for (const path of ["/api/my-books", "/api/reservations"]) {
    await expectDocumented(await request.get(path), `GET ${path}`, 401);
  }
  await expectDocumented(await request.post("/api/books", { data }), "POST /api/books", 401);
  await signInViaApi(request, "Ana");
  await expectDocumented(await request.post("/api/books", { data }), "POST /api/books", 403);
  await signInViaApi(request, "Lib");
  await expectDocumented(await request.post("/api/books", { data }), "POST /api/books", 201);
});
