import { expect, test } from "@playwright/test";
import { PASSWORD, seedBoxOffice, signInViaApi, signInViaForm } from "./fixtures";

let scarceId: number;
let plentifulId: number;

test.beforeEach(async () => {
  ({ scarceId, plentifulId } = await seedBoxOffice());
});

test("a cancelled seat goes to the person waiting for it, not to a newcomer", async ({ browser }) => {
  const [ana, ben, cy] = await Promise.all(
    ["Ana", "Ben", "Cy"].map(async (name) => {
      const page = await (await browser.newContext()).newPage();
      await signInViaForm(page, name);
      return page;
    })
  );
  const event = `/events/${scarceId}`;

  await ana.goto(event);
  await ana.getByRole("button", { name: "Claim ticket" }).click();
  await expect(ana.getByText("You have a ticket for this event.")).toBeVisible();
  await expect(ana.getByRole("button", { name: "Join the waitlist" })).toHaveCount(0);

  await ben.goto(event);
  await ben.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(ben.getByText("You are number 1 of 1 in line.")).toBeVisible();

  await ana.goto("/my-tickets");
  await ana.getByRole("button", { name: "Cancel ticket for The Only Seat" }).click();
  await ana.getByRole("button", { name: "Keep my ticket" }).click();
  await ana.getByRole("button", { name: "Cancel ticket for The Only Seat" }).click();
  await ana.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(ana.getByRole("list", { name: "Past and cancelled" })).toContainText("Cancelled");
  await expect(ana.getByRole("list", { name: "Upcoming" })).toHaveCount(0);

  // Cy finds no seat to claim, only the queue.
  await cy.goto(event);
  await expect(cy.getByText("Sold out")).toBeVisible();
  await expect(cy.getByRole("button", { name: "Claim ticket" })).toHaveCount(0);
  await expect(cy.getByRole("button", { name: "Join the waitlist" })).toBeVisible();

  await ben.goto("/my-tickets");
  await expect(ben.getByText("A seat is held for you until")).toBeVisible();
  await ben.getByRole("button", { name: "Claim ticket for The Only Seat" }).click();
  await expect(ben.getByRole("list", { name: "Upcoming" })).toContainText("The Only Seat");
  await expect(ben.getByText("A seat is held for you until")).toHaveCount(0);
});

test("joining the waitlist right after the page opens always shows", async ({ page, request }) => {
  // The refreshed page was sometimes thrown away while the first one was still
  // streaming in, about once in six tries. Hence the repeats.
  await signInViaApi(request, "Ana");
  await request.post("/api/tickets", { data: { eventId: scarceId } });
  await signInViaForm(page, "Ben");

  for (let i = 0; i < 12; i++) {
    await page.goto(`/events/${scarceId}`);
    await page.getByRole("button", { name: "Join the waitlist" }).click();
    await expect(page.getByText("You are number 1 of 1 in line.")).toBeVisible();
    await page.getByRole("button", { name: "Leave the waitlist" }).click();
    await expect(page.getByRole("button", { name: "Join the waitlist" })).toBeVisible();
  }
});

test("a page that is out of date says why the claim failed and catches up", async ({ page, request }) => {
  await signInViaForm(page, "Ben");
  await page.goto(`/events/${scarceId}`);
  await signInViaApi(request, "Ana");
  await request.post("/api/tickets", { data: { eventId: scarceId } });

  await page.getByRole("button", { name: "Claim ticket" }).click();
  await expect(page.getByRole("button", { name: "Join the waitlist" })).toBeVisible();
  await expect(page.getByText("This event is sold out.")).toBeVisible();
});

test("an organizer adds an event, and a visitor finds it by searching", async ({ page, browser }) => {
  await signInViaForm(page, "Org");
  await page.getByRole("link", { name: "Box office" }).click();
  await page.getByRole("link", { name: "Add an event" }).click();
  await page.getByRole("button", { name: "Add event" }).click();
  await expect(page.getByText("This field is required.")).toHaveCount(3);

  await page.getByLabel("Title").fill("Harbour Jazz");
  await page.getByLabel("Host or performer").fill("The Quartet");
  await page.getByLabel("Venue").fill("Pier 4");
  await page.getByLabel("Starts").fill("2099-07-01T19:30");
  await page.getByLabel("Number of seats").fill("25");
  await page.getByRole("button", { name: "Add event" }).click();
  await expect(page.getByRole("heading", { name: "Harbour Jazz" })).toBeVisible();
  await expect(page.getByText("July 1, 2099, 7:30 p.m.")).toBeVisible();

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto("/events");
  await visitor.getByLabel("Search").fill("pier");
  await expect(visitor).toHaveURL(/search=pier/);
  await expect(visitor.getByRole("main").getByRole("listitem")).toHaveCount(1);
  await visitor.getByRole("link", { name: "Harbour Jazz" }).click();
  await expect(visitor.getByRole("link", { name: "Sign in to claim a ticket" })).toBeVisible();
});

test("staff pages stay closed to attendees and strangers", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/signin/);
  await signInViaForm(page, "Ana");
  for (const path of ["/admin", "/events/new"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/events$/);
  }
});

test("signing in returns to the page it came from, and never to another site", async ({ page }) => {
  const signIn = async () => {
    await page.getByLabel("Email").fill("ana@test.local");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  };
  await page.goto(`/events/${plentifulId}`);
  await page.getByRole("link", { name: "Sign in to claim a ticket" }).click();
  await signIn();
  await expect(page.getByRole("button", { name: "Claim ticket" })).toBeVisible();

  await page.goto(`/signin?callbackUrl=${encodeURIComponent("/\\example.com")}`);
  await signIn();
  await expect(page).toHaveURL(/localhost:\d+\/events$/);
});

test("old library links lead somewhere useful", async ({ page }) => {
  await page.goto("/books/12");
  await expect(page.getByRole("heading", { name: "Upcoming events" })).toBeVisible();
});
