import { readFileSync } from "node:fs";
import { expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import Ajv from "ajv/dist/2020";
import addFormats from "ajv-formats";
import bcrypt from "bcrypt";
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { accounts, eventCategories, events } from "../src/db/schema";

export const PASSWORD = "correct-horse-battery";

/** Starts from three attendees, an organizer and two events, one with a single seat. */
export async function seedBoxOffice() {
  await db.execute(
    sql`truncate table ${accounts}, ${events}, ${eventCategories} restart identity cascade`
  );

  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  await db.insert(accounts).values(
    ["Ana", "Ben", "Cy", "Org"].map((name) => ({
      name,
      email: `${name.toLowerCase()}@test.local`,
      passwordHash,
      role: name === "Org" ? "organizer" : "attendee",
    }))
  );

  const [category] = await db
    .insert(eventCategories)
    .values({ name: "Music" })
    .returning({ id: eventCategories.id });
  const shared = {
    host: "A. Host",
    venue: "Test Hall",
    categoryId: category.id,
    startsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  };
  const [scarce, plentiful] = await db
    .insert(events)
    .values([
      { ...shared, title: "The Only Seat", capacity: 1, seatsFree: 1 },
      { ...shared, title: "Room For Everyone", capacity: 50, seatsFree: 50 },
    ])
    .returning({ id: events.id });
  return { scarceId: scarce.id, plentifulId: plentiful.id };
}

export async function signInViaForm(page: Page, name: string) {
  await page.goto("/signin");
  await page.getByLabel("Email").fill(`${name.toLowerCase()}@test.local`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/events");
}

/** Signs in over HTTP; the context keeps the session cookie. */
export async function signInViaApi(request: APIRequestContext, name: string) {
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  await request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: `${name.toLowerCase()}@test.local`, password: PASSWORD, json: "true" },
  });
}

const spec = JSON.parse(readFileSync("public/openapi.json", "utf8"));
const ajv = new Ajv({ strict: false });
addFormats(ajv);
ajv.addSchema(spec, "spec");

const escapePointer = (part: string) =>
  encodeURIComponent(part.replaceAll("~", "~0").replaceAll("/", "~1"));

/** Asserts the status, and that the body has the shape openapi.json promises for it. */
export async function expectDocumented(
  response: APIResponse,
  operation: string,
  status: number
) {
  const body = await response.json();
  expect(response.status(), JSON.stringify(body)).toBe(status);

  const [method, path] = operation.split(" ");
  const pointer = ["paths", path, method.toLowerCase(), "responses", String(status), "content", "application/json", "schema"]
    .map(escapePointer)
    .join("/");
  const validate = ajv.getSchema(`spec#/${pointer}`);
  expect(validate, `${operation} does not document ${status}`).toBeTruthy();
  expect(validate!(body), `${operation} ${status}: ${ajv.errorsText(validate!.errors)}`).toBe(true);
  return body;
}
