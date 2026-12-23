import { readFileSync } from "node:fs";
import { expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import Ajv from "ajv/dist/2020";
import addFormats from "ajv-formats";
import bcrypt from "bcrypt";
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { books, categories, users } from "../src/db/schema";

export const PASSWORD = "correct-horse-battery";

/** Starts from an empty library with three borrowers, a librarian and two titles. */
export async function seedLibrary() {
  await db.execute(sql`truncate table ${users}, ${books}, ${categories} restart identity cascade`);

  const password = await bcrypt.hash(PASSWORD, 4);
  await db.insert(users).values(
    ["Ana", "Ben", "Cy"]
      .map((name) => ({ name, email: `${name.toLowerCase()}@test.local`, password, role: "student" }))
      .concat({ name: "Lib", email: "lib@test.local", password, role: "librarian" })
  );

  const [category] = await db
    .insert(categories)
    .values({ name: "Computer Science" })
    .returning({ id: categories.id });
  const [scarce, plentiful] = await db
    .insert(books)
    .values([
      { title: "The Only Copy", author: "A. Writer", totalCopies: 1, availableCopies: 1, categoryId: category.id },
      { title: "Plenty To Go Round", author: "B. Writer", totalCopies: 5, availableCopies: 5, categoryId: category.id },
    ])
    .returning({ id: books.id });
  return { scarceId: scarce.id, plentifulId: plentiful.id };
}

export async function signInViaForm(page: Page, name: string) {
  await page.goto("/signin");
  await page.getByLabel("Email").fill(`${name.toLowerCase()}@test.local`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/books");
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
