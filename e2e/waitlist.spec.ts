import { expect, test } from "@playwright/test";
import { seedLibrary, signInViaApi, signInViaForm } from "./fixtures";

let scarceId: number;

test.beforeEach(async () => {
  ({ scarceId } = await seedLibrary());
});

test("a returned book goes to the person waiting for it, not to a walk-up", async ({ browser }) => {
  const [ana, ben, cy] = await Promise.all(
    ["Ana", "Ben", "Cy"].map(async (name) => {
      const page = await (await browser.newContext()).newPage();
      await signInViaForm(page, name);
      return page;
    })
  );
  const book = `/books/${scarceId}`;

  await ana.goto(book);
  await ana.getByRole("button", { name: "Borrow" }).click();
  await expect(ana.getByText("You have this book until")).toBeVisible();
  // The borrower used to be offered a place in the queue for their own copy.
  await expect(ana.getByRole("button", { name: "Join the waitlist" })).toHaveCount(0);

  await ben.goto(book);
  await ben.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(ben.getByText("You are number 1 of 1 in line.")).toBeVisible();

  await ana.goto("/my-books");
  await ana.getByRole("button", { name: "Return The Only Copy" }).click();
  await expect(ana.getByRole("list", { name: "Loans" }).locator(".chip")).toHaveText("Returned");

  // Cy finds no copy to borrow, only the queue.
  await cy.goto(book);
  await expect(cy.getByText("No copies on the shelf")).toBeVisible();
  await expect(cy.getByRole("button", { name: "Borrow" })).toHaveCount(0);
  await expect(cy.getByRole("button", { name: "Join the waitlist" })).toBeVisible();

  await ben.goto("/my-books");
  await expect(ben.getByText("Ready to collect")).toBeVisible();
  await ben.getByRole("button", { name: "Borrow" }).click();
  await expect(ben.getByText("Ready to collect")).toHaveCount(0);
  await expect(ben.getByRole("list", { name: "Loans" }).getByText("Due in 14 days")).toBeVisible();
});

test("joining the waitlist right after the page opens always shows", async ({ page, request }) => {
  // The refreshed page was sometimes thrown away while the first one was still
  // streaming in, about once in six tries. Hence the repeats.
  await signInViaApi(request, "Ana");
  await request.post("/api/borrow", { data: { bookId: scarceId } });
  await signInViaForm(page, "Ben");

  for (let i = 0; i < 12; i++) {
    await page.goto(`/books/${scarceId}`);
    await page.getByRole("button", { name: "Join the waitlist" }).click();
    await expect(page.getByText("You are number 1 of 1 in line.")).toBeVisible();
    await page.getByRole("button", { name: "Leave the waitlist" }).click();
    await expect(page.getByRole("button", { name: "Join the waitlist" })).toBeVisible();
  }
});

test("staff pages stay closed to borrowers and strangers", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/signin/);
  await signInViaForm(page, "Ana");
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/books$/);
});

test("signing in never sends anyone to another site", async ({ page }) => {
  await page.goto(`/signin?callbackUrl=${encodeURIComponent("/\\example.com")}`);
  await page.getByLabel("Email").fill("ana@test.local");
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:\d+\/books$/);
});
